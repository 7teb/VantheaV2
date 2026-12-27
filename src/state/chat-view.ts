import { own_send } from "../../shared/chat.ts";
import type { FinalStatus } from "../../shared/events.ts";
import type { CompactResult } from "../../shared/ipc/chats.ts";
import { api } from "../api/bridge.ts";
import type { Delivery } from "../api/smoother.ts";
import { start_stream } from "../api/stream.ts";
import { taken_steer_id } from "./chat-drafts.ts";
import { begin_load, empty_chat_view, fail_load, finish_load, open_entry, receive, receive_questions, set_context, stale_chats, type ChatViewState } from "./chat-view-reduce.ts";
import { create_store } from "./create-store.ts";
import { without } from "./record.ts";
import { refold_turns } from "./turn-folds.ts";
import { turn_leader } from "./turn-groups.ts";

export const chat_view_store = create_store<ChatViewState>(empty_chat_view);

type EndListener = (chat_id: string, status: FinalStatus, message_id: string) => void;

type SteerListener = (chat_id: string, steer_id: string) => void;

const steer_listeners = new Set<SteerListener>();

export const on_steer_taken = (listener: SteerListener): (() => void) => {
  steer_listeners.add(listener);
  return () => {
    steer_listeners.delete(listener);
  };
};

const end_listeners = new Set<EndListener>();

export const on_turn_end = (listener: EndListener): (() => void) => {
  end_listeners.add(listener);
  return () => {
    end_listeners.delete(listener);
  };
};

const reload_stale = () => {
  for (const chat_id of stale_chats(chat_view_store.get())) {
    void load_chat(chat_id);
  }
};

const chat_requests = new Map<string, symbol>();

export const load_chat = async (chat_id: string) => {
  const request = Symbol();
  chat_requests.set(chat_id, request);
  chat_view_store.update((state) => begin_load(state, chat_id));
  try {
    const chat = await api.invoke("chats:get", chat_id);
    if (chat_requests.get(chat_id) !== request) return;
    chat_view_store.update((state) => finish_load(state, chat_id, chat));
  } catch (error) {
    console.error(`[chat-view] chats:get failed for chat ${chat_id}`, error);
    if (chat_requests.get(chat_id) === request) {
      chat_view_store.update((state) => fail_load(state, chat_id));
    }
    return;
  } finally {
    if (chat_requests.get(chat_id) === request) chat_requests.delete(chat_id);
  }
  reload_stale();
};

const refresh_context = async (chat_id: string) => {
  try {
    const usage = await api.invoke("turn:context", chat_id);
    chat_view_store.update((state) => set_context(state, chat_id, usage));
  } catch (error) {
    console.error(`[chat-view] turn:context failed for chat ${chat_id}`, error);
  }
};

export const compact_chat_now = async (chat_id: string): Promise<CompactResult["status"]> => {
  try {
    const result = await api.invoke("turn:compact", chat_id);
    return result.status;
  } catch (error) {
    console.error(`[chat-view] turn:compact failed for chat ${chat_id}`, error);
    return "failed";
  }
};

export const open_chat_view = (chat_id: string) => {
  const entry = chat_view_store.get().entries[chat_id];
  if (entry && entry.status !== "failed") {
    chat_view_store.update((state) => open_entry(state, chat_id));
  } else {
    void load_chat(chat_id);
  }
  void refresh_context(chat_id);
};

const turn_before = (chat_id: string, message_id: string): string | null => {
  const messages = chat_view_store.get().entries[chat_id]?.chat?.messages ?? [];
  const at = messages.findIndex((message) => message.id === message_id);
  const before = at < 0 ? messages : messages.slice(0, at);
  const last = before.findLast((message) => message.role === "assistant")?.id ?? null;
  return last === null ? null : turn_leader(before, last);
};

const deliver = (batch: Delivery[]) => {
  chat_view_store.update((state) => receive(state, batch));
  reload_stale();
  for (const delivery of batch) {
    if (delivery.kind === "appended" && own_send(delivery.message)) {
      refold_turns(delivery.chat_id, turn_before(delivery.chat_id, delivery.message.id));
      continue;
    }
    if (delivery.kind !== "event") {
      continue;
    }
    const event = delivery.event;
    const steer_id = taken_steer_id(event);
    if (steer_id) {
      for (const listener of [...steer_listeners]) {
        listener(event.chat_id, steer_id);
      }
      continue;
    }
    if (event.type !== "end") {
      continue;
    }
    const { chat_id, status, message_id } = event;
    if (chat_view_store.get().entries[chat_id]) {
      void refresh_context(chat_id);
    }
    for (const listener of [...end_listeners]) {
      listener(chat_id, status, message_id);
    }
  }
};

export const init_chat_view = (): (() => void) => {
  const stops = [
    start_stream(deliver),
    api.on("chats:removed", ({ chat_id }) =>
      chat_view_store.update((state) => ({ entries: without(state.entries, chat_id), recent: state.recent.filter((id) => id !== chat_id) })),
    ),
    api.on("questions:changed", ({ chat_id, questions }) => chat_view_store.update((state) => receive_questions(state, chat_id, questions))),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
};
