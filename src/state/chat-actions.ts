import type { ApprovalDecision } from "../../shared/approval.ts";
import type { CommandOrigin } from "../../shared/chat.ts";
import { api } from "../api/bridge.ts";
import { open_chat } from "./ui.ts";

export type ActionResult = { ok: true } | { ok: false; error: string };

export const failure = (error: unknown): ActionResult => ({ ok: false, error: error instanceof Error ? error.message : String(error) });

const ok: ActionResult = { ok: true };

export const edit_message = async (chat_id: string, message_id: string, text: string): Promise<ActionResult> => {
  try {
    await api.invoke("turn:edit", chat_id, message_id, text);
    return ok;
  } catch (error) {
    console.error(`[chat] turn:edit failed for chat ${chat_id} message ${message_id}`, error);
    return failure(error);
  }
};

export const fork_chat = async (chat_id: string, message_id: string): Promise<ActionResult> => {
  try {
    const meta = await api.invoke("chats:fork", chat_id, message_id);
    open_chat(meta.id, meta.project_path);
    return ok;
  } catch (error) {
    console.error(`[chat] chats:fork failed for chat ${chat_id} message ${message_id}`, error);
    return failure(error);
  }
};

export const continue_turn = async (chat_id: string): Promise<ActionResult> => {
  try {
    await api.invoke("turn:continue", chat_id);
    return ok;
  } catch (error) {
    console.error(`[chat] turn:continue failed for chat ${chat_id}`, error);
    return failure(error);
  }
};

export const set_auto_resume = async (chat_id: string, message_id: string, enabled: boolean): Promise<ActionResult> => {
  try {
    await api.invoke("turn:auto_resume", chat_id, message_id, enabled);
    return ok;
  } catch (error) {
    console.error(`[chat] turn:auto_resume failed for chat ${chat_id} message ${message_id}`, error);
    return failure(error);
  }
};

export const accept_plan = async (chat_id: string, message_id: string, call_id: string | null): Promise<ActionResult> => {
  try {
    await api.invoke("turn:accept_plan", chat_id, message_id, call_id);
    return ok;
  } catch (error) {
    console.error(`[chat] turn:accept_plan failed for chat ${chat_id} message ${message_id}`, error);
    return failure(error);
  }
};

export const undo_turn = async (chat_id: string, message_id: string): Promise<ActionResult> => {
  try {
    await api.invoke("turn:undo", chat_id, message_id);
    return ok;
  } catch (error) {
    console.error(`[chat] turn:undo failed for chat ${chat_id} message ${message_id}`, error);
    return failure(error);
  }
};

export const init_turn = async (chat_id: string, command: CommandOrigin, argument: string | null): Promise<ActionResult> => {
  try {
    await api.invoke("turn:init", chat_id, command, argument);
    return ok;
  } catch (error) {
    console.error(`[chat] turn:init failed for chat ${chat_id} (${argument === null ? command : `${command} ${argument}`})`, error);
    return failure(error);
  }
};

export const answer_approval = async (chat_id: string, request_id: string, decision: ApprovalDecision): Promise<ActionResult | null> => {
  try {
    return (await api.invoke("turn:approve", chat_id, request_id, decision)) ? ok : null;
  } catch (error) {
    console.error(`[chat] turn:approve failed for chat ${chat_id} approval ${request_id}`, error);
    return failure(error);
  }
};

export const hold_approval = async (chat_id: string, request_id: string): Promise<void> => {
  try {
    await api.invoke("turn:hold_approval", chat_id, request_id);
  } catch (error) {
    console.error(`[chat] turn:hold_approval failed for chat ${chat_id} approval ${request_id}`, error);
  }
};

const external_pattern = /^(https?:|mailto:)/i;

export const is_external_url = (url: string) => external_pattern.test(url);

export const open_external = (url: string) => {
  if (!is_external_url(url)) {
    return;
  }
  api.invoke("shell:open_external", url).catch((error) => console.error(`[chat] shell:open_external failed for ${url}`, error));
};

export const reveal_path = (path: string) => {
  api.invoke("shell:reveal_path", path).catch((error) => console.error(`[chat] shell:reveal_path failed for ${path}`, error));
};

const copy_through_selection = (text: string): boolean => {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.setAttribute("aria-hidden", "true");
  Object.assign(area.style, { position: "fixed", top: "0", left: "0", width: "1px", height: "1px", opacity: "0", pointerEvents: "none" });
  document.body.append(area);
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } finally {
    area.remove();
    focused?.focus({ preventScroll: true });
  }
};

export const copy_text = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard === undefined) {
      const copied = copy_through_selection(text);
      if (!copied) {
        console.error(`[chat] copying ${text.length} chars through the selection was refused by the browser`);
      }
      return copied;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.error(`[chat] clipboard write failed for ${text.length} chars`, error);
    return false;
  }
};
