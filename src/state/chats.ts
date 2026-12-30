import type { ChatMeta } from "../../shared/chat.ts";
import type { ModelChoice } from "../../shared/models.ts";
import { api } from "../api/bridge.ts";
import { create_store } from "./create-store.ts";
import { start_new_chat, ui_store } from "./ui.ts";

export type ChatsState = { status: "loading" | "ready" | "failed"; list: ChatMeta[] };

type ChatPatch = Partial<Pick<ChatMeta, "title" | "pinned" | "archived" | "choice">>;

type ChatChange = { kind: "changed"; meta: ChatMeta } | { kind: "removed"; chat_id: string };

export const chats_store = create_store<ChatsState>({ status: "loading", list: [] });

const apply_change = (list: ChatMeta[], change: ChatChange): ChatMeta[] => {
  if (change.kind === "removed") {
    return list.filter((chat) => chat.id !== change.chat_id);
  }
  const index = list.findIndex((chat) => chat.id === change.meta.id);
  if (index === -1) {
    return [change.meta, ...list];
  }
  return list.map((chat, position) => (position === index ? change.meta : chat));
};

const set_list = (list: ChatMeta[]) => {
  chats_store.set({ status: "ready", list });
  const active = ui_store.get().active_chat_id;
  if (active === null) {
    return;
  }
  const chat = list.find((entry) => entry.id === active);
  if (!chat) {
    start_new_chat(ui_store.get().project_path);
    return;
  }
  if (ui_store.get().project_path !== chat.project_path) {
    ui_store.update((state) => ({ ...state, project_path: chat.project_path }));
  }
};

const early: ChatChange[] = [];

const event_counts = new Map<string, number>();

const receive = (change: ChatChange) => {
  const current = chats_store.get();
  if (current.status !== "ready") {
    early.push(change);
    return;
  }
  set_list(apply_change(current.list, change));
};

export const load_chats = async () => {
  chats_store.set({ status: "loading", list: chats_store.get().list });
  try {
    const list = await api.invoke("chats:list");
    set_list(early.splice(0).reduce(apply_change, list));
  } catch (error) {
    console.error("[chats] chats:list failed", error);
    chats_store.set({ status: "failed", list: [] });
  }
};

const receive_event = (change: ChatChange) => {
  const chat_id = change.kind === "removed" ? change.chat_id : change.meta.id;
  event_counts.set(chat_id, (event_counts.get(chat_id) ?? 0) + 1);
  receive(change);
};

const update_chat = async (chat_id: string, patch: ChatPatch) => {
  const seen = event_counts.get(chat_id);
  const meta = await api.invoke("chats:update", chat_id, patch);
  if (event_counts.get(chat_id) === seen) {
    receive({ kind: "changed", meta });
  }
};

export const init_chats = (): (() => void) => {
  void load_chats();
  const stop_changed = api.on("chats:changed", (meta) => receive_event({ kind: "changed", meta }));
  const stop_removed = api.on("chats:removed", ({ chat_id }) => receive_event({ kind: "removed", chat_id }));
  return () => {
    stop_changed();
    stop_removed();
  };
};

export const rename_chat = (chat_id: string, title: string) => update_chat(chat_id, { title });

export const set_chat_pinned = (chat_id: string, pinned: boolean) => update_chat(chat_id, { pinned });

export const set_chat_choice = (chat_id: string, choice: ModelChoice) => update_chat(chat_id, { choice });

export const set_chat_archived = async (chat_id: string, archived: boolean) => {
  await update_chat(chat_id, { archived });
  const ui = ui_store.get();
  if (archived && ui.active_chat_id === chat_id) {
    start_new_chat(ui.project_path);
  }
};

export const archive_all_chats = () => api.invoke("chats:archive_all");

export const delete_all_chats = () => api.invoke("chats:delete_all");

export const delete_chat = async (chat_id: string) => {
  await api.invoke("chats:delete", chat_id);
  receive({ kind: "removed", chat_id });
};
