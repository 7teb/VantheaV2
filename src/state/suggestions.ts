import { api } from "../api/bridge.ts";
import { chat_messages, type ChatViewState } from "./chat-view-reduce.ts";
import { create_store } from "./create-store.ts";
import { without } from "./record.ts";

export type Suggestion = { message_id: string; text: string };

export type SuggestionState = Record<string, Suggestion>;

export const suggestions_store = create_store<SuggestionState>({});

const accepted_key = "vx.suggestion_accepted";

export const suggestion_hint_store = create_store(localStorage.getItem(accepted_key) === null);

export const learned_suggestions = () => {
  localStorage.setItem(accepted_key, "1");
  suggestion_hint_store.set(false);
};

export const drop_suggestion = (chat_id: string) => suggestions_store.update((state) => without(state, chat_id));

export const fitting_suggestion = (suggestions: SuggestionState, view: ChatViewState, chat_id: string | null): string | null => {
  const suggestion = chat_id === null ? undefined : suggestions[chat_id];
  if (chat_id === null || !suggestion) {
    return null;
  }
  return chat_messages(view, chat_id).at(-1)?.id === suggestion.message_id ? suggestion.text : null;
};

export const init_suggestions = (): (() => void) => {
  const stops = [
    api.on("chats:suggestion", ({ chat_id, message_id, text }) => suggestions_store.update((state) => ({ ...state, [chat_id]: { message_id, text } }))),
    api.on("chats:removed", ({ chat_id }) => drop_suggestion(chat_id)),
  ];
  return () => stops.forEach((stop) => stop());
};
