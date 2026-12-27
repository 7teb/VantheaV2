import { has_agent_notes } from "../agents/reports.ts";
import { running_direct } from "../agents/team.ts";
import { claude_session_of } from "../chats/claude-session.ts";
import { save_meta_field } from "../chats/meta-field.ts";
import { get_chat } from "../chats/store.ts";
import type { ApiMessage } from "../model/types.ts";
import { get_settings } from "../settings/store.ts";
import { error_text } from "../storage/coerce.ts";
import { is_active } from "../turn/active.ts";
import type { TurnSession } from "../turn/session.ts";
import { running_workflows_in_chat } from "../workflows/store.ts";
import { ask_in_claude_fork } from "./claude.ts";
import { parse_suggestion, suggestion_request } from "./prompt.ts";
import { ask_in_round } from "./round.ts";

export type FinishedTurn = { session: TurnSession; api_messages: ApiMessage[]; claude: boolean };

const running = new Map<string, AbortController>();

export const cancel_suggestion = (chat_id: string): void => {
  running.get(chat_id)?.abort(new Error("the suggestion is no longer needed"));
  running.delete(chat_id);
};

export const drop_suggestion = (chat_id: string): void => {
  cancel_suggestion(chat_id);
  save_meta_field(chat_id, "suggestion", null).catch((error) => console.error(`[suggest] removing the suggestion of chat ${chat_id} failed: ${error_text(error)}`));
};

export const cancel_suggestions = (): void => [...running.keys()].forEach(cancel_suggestion);

const waits_for_user = async (chat_id: string, message_id: string): Promise<boolean> => {
  const last = (await get_chat(chat_id))?.messages.at(-1);
  return (
    last?.role === "assistant" &&
    last.id === message_id &&
    last.status === "done" &&
    !is_active(chat_id) &&
    !has_agent_notes(chat_id) &&
    running_direct(chat_id) + running_workflows_in_chat(chat_id) === 0
  );
};

const ask = async ({ session, api_messages, claude }: FinishedTurn, signal: AbortSignal): Promise<string> => {
  if (!claude) {
    return ask_in_round(session, api_messages, suggestion_request, signal);
  }
  const source = await claude_session_of(session.chat_id);
  return source ? ask_in_claude_fork(session, api_messages, source, suggestion_request, signal) : "";
};

export const suggest_next_message = async (turn: FinishedTurn): Promise<void> => {
  const { chat_id, message_id } = turn.session;
  if (!get_settings().suggest_next || !(await waits_for_user(chat_id, message_id))) {
    return;
  }
  cancel_suggestion(chat_id);
  const controller = new AbortController();
  running.set(chat_id, controller);
  try {
    const text = parse_suggestion(await ask(turn, controller.signal));
    if (text && !controller.signal.aborted && get_settings().suggest_next && (await waits_for_user(chat_id, message_id))) {
      await save_meta_field(chat_id, "suggestion", { message_id, text });
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(`[suggest] the next message for chat ${chat_id} was not suggested: ${error_text(error)}`);
    }
  } finally {
    if (running.get(chat_id) === controller) {
      running.delete(chat_id);
    }
  }
};
