import type { ChatSuggestion } from "../../shared/chat.ts";
import { api } from "../api/bridge.ts";
import { chat_messages, type ChatViewState } from "./chat-view-reduce.ts";
import { chats_store } from "./chats.ts";
import { create_store } from "./create-store.ts";

const accepted_key = "vx.suggestion_accepted";

export const suggestion_hint_store = create_store(localStorage.getItem(accepted_key) === null);

export const learned_suggestions = () => {
  localStorage.setItem(accepted_key, "1");
  suggestion_hint_store.set(false);
};

export const drop_suggestion = (chat_id: string) => {
  chats_store.update((state) => ({
    ...state,
    list: state.list.map((chat) => {
      if (chat.id !== chat_id) {
        return chat;
      }
      const { suggestion, ...rest } = chat;
      return rest;
    }),
  }));
  api.invoke("chats:drop_suggestion", chat_id).catch((error) => console.error(`[chats] chats:drop_suggestion failed for chat ${chat_id}`, error));
};

export const fitting_suggestion = (suggestion: ChatSuggestion | undefined, view: ChatViewState, chat_id: string | null): string | null => {
  if (chat_id === null || !suggestion) {
    return null;
  }
  return chat_messages(view, chat_id).at(-1)?.id === suggestion.message_id ? suggestion.text : null;
};
