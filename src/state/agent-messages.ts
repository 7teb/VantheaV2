import { message_limits } from "../../shared/ipc/chats.ts";
import type { Step } from "../../shared/chat.ts";
import { api } from "../api/bridge.ts";
import { random_id } from "../api/random-id.ts";
import type { RunRef } from "./agents-reduce.ts";
import { create_store } from "./create-store.ts";
import { without } from "./record.ts";

export type OwnMessage = { steer_id: string; text: string; failed: boolean };

type AgentMessages = { waiting: Record<string, OwnMessage[]>; drafts: Record<string, string> };

export const agent_messages_store = create_store<AgentMessages>({ waiting: {}, drafts: {} });

const no_messages: OwnMessage[] = [];

export const waiting_messages = (state: AgentMessages, run_id: string): OwnMessage[] => state.waiting[run_id] ?? no_messages;

export const unread_messages = (messages: OwnMessage[], steps: Step[]): OwnMessage[] => {
  const read = new Set(steps.flatMap((step) => (step.kind === "steer" && step.steer_id ? [step.steer_id] : [])));
  return messages.filter((message) => !read.has(message.steer_id));
};

export const set_agent_draft = (run_id: string, text: string) =>
  agent_messages_store.update((state) => ({ ...state, drafts: text ? { ...state.drafts, [run_id]: text } : without(state.drafts, run_id) }));

const update_waiting = (run_id: string, change: (messages: OwnMessage[]) => OwnMessage[]) =>
  agent_messages_store.update((state) => {
    const next = change(waiting_messages(state, run_id));
    return { ...state, waiting: next.length ? { ...state.waiting, [run_id]: next } : without(state.waiting, run_id) };
  });

export const send_agent_message = async ({ agent_id, run_id }: RunRef): Promise<void> => {
  const text = (agent_messages_store.get().drafts[run_id] ?? "").trim().slice(0, message_limits.text);
  if (!text) {
    return;
  }
  const steer_id = random_id();
  set_agent_draft(run_id, "");
  update_waiting(run_id, (messages) => [...messages, { steer_id, text, failed: false }]);
  let delivered = false;
  try {
    delivered = await api.invoke("agents:message", agent_id, run_id, text, steer_id);
  } catch (error) {
    console.error(`[agents] agents:message failed for agent ${agent_id} run ${run_id}`, error);
  }
  if (!delivered) {
    update_waiting(run_id, (messages) => messages.map((message) => (message.steer_id === steer_id ? { ...message, failed: true } : message)));
  }
};

export const init_agent_messages = (): (() => void) =>
  api.on("agent:event", (event) => {
    if (event.type === "steer" && event.steer_id) {
      update_waiting(event.run_id, (messages) => messages.filter((message) => message.steer_id !== event.steer_id));
    }
  });
