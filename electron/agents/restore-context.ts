import type { ApiMessage } from "../model/types.ts";
import { as_record } from "../storage/coerce.ts";
import { api_call_id } from "../turn/call.ts";
import { interrupted_text } from "../turn/interrupt.ts";
import { close_open_calls, read_context_log } from "./context-log.ts";
import { read_journal } from "./journal.ts";
import { parse_event, type AgentRecord } from "./records.ts";
import { context_log_file, load_context, parse_context, run_file } from "./store.ts";

export const unrun_call_text = "[not executed: the run stopped before this call ran]";

const lost_media_text = "[The image or audio of this call is no longer attached: the run stopped before it was added to your context. The call itself is done; load the image or audio again if you still need it.]";

const last_calls = (messages: ApiMessage[]): string[] => {
  const last = messages.findLast((message) => message.role === "assistant" && message.tool_calls?.length);
  return last?.role === "assistant" ? (last.tool_calls ?? []).map((call) => call.id) : [];
};

const call_outcomes = async (agent: AgentRecord, calls: string[]): Promise<(call_id: string) => string> => {
  const run = agent.runs.findLast((entry) => calls.some((call_id) => call_id.startsWith(api_call_id(entry.run_id, ""))));
  if (!run) {
    return () => interrupted_text("", "run");
  }
  const results = new Map<string, string>();
  const started = new Set<string>();
  const waiting = new Set<string>();
  let ended = false;
  for (const value of await read_journal(run_file(agent.agent_id, run.run_id))) {
    const event = parse_event(value, agent.chat_id);
    if (event?.type === "tool_start") {
      started.add(api_call_id(run.run_id, event.call_id));
    } else if (event?.type === "tool_approval") {
      waiting.add(api_call_id(run.run_id, event.call_id));
    } else if (event?.type === "tool_decision") {
      waiting.delete(api_call_id(run.run_id, event.call_id));
    } else if (event?.type === "tool_end") {
      const lost = as_record(value).carried_media === true;
      results.set(api_call_id(run.run_id, event.call_id), lost ? `${event.result_text}\n${lost_media_text}` : event.result_text);
    } else if (event?.type === "end") {
      ended = true;
    }
  }
  return (call_id) => results.get(call_id) ?? (waiting.has(call_id) || (ended && !started.has(call_id)) ? unrun_call_text : interrupted_text("", "run"));
};

export const restore_context = async (agent: AgentRecord): Promise<ApiMessage[]> => {
  const logged = await read_context_log(context_log_file(agent.agent_id));
  if (!logged) {
    return load_context(agent);
  }
  const messages = parse_context(logged);
  return close_open_calls(messages, await call_outcomes(agent, last_calls(messages)));
};
