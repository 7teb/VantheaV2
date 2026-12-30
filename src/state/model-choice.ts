import type { Message } from "../../shared/chat.ts";
import { catalog_choice, chat_choice, has_major, settings_choice, type ModelCatalog, type ModelChoice, type SpeedTier } from "../../shared/models.ts";
import type { Settings } from "../../shared/settings.ts";
import { chat_view_store } from "./chat-view.ts";
import { chats_store, set_chat_choice } from "./chats.ts";
import { models_store } from "./models.ts";
import { settings_store, update_settings } from "./settings.ts";
import { ui_store } from "./ui.ts";

export const resolve_choice = (
  chat_id: string | null,
  stored: ModelChoice | undefined,
  messages: readonly Message[] | undefined,
  catalog: ModelCatalog | null,
  settings: Pick<Settings, "model" | "effort" | "major"> | null,
  new_chat_pro: boolean,
  new_chat_tier: SpeedTier | null,
): ModelChoice | null => {
  if (!settings) {
    return null;
  }
  if (chat_id === null) {
    return catalog_choice(catalog?.models ?? [], { ...settings_choice(settings), pro: new_chat_pro, ...(new_chat_tier ? { tier: new_chat_tier } : {}) });
  }
  return chat_choice(stored, messages, catalog, settings_choice(settings));
};

const stored_choice = (chat_id: string | null): ModelChoice | undefined =>
  chat_id === null ? undefined : chats_store.get().list.find((chat) => chat.id === chat_id)?.choice;

export const choice_for = (chat_id: string | null, stored = stored_choice(chat_id)): ModelChoice | null =>
  resolve_choice(
    chat_id,
    stored,
    chat_id === null ? undefined : chat_view_store.get().entries[chat_id]?.chat?.messages,
    models_store.get().catalog,
    settings_store.get(),
    ui_store.get().new_chat_pro,
    ui_store.get().new_chat_tier,
  );

export const set_choice = async (chat_id: string | null, choice: ModelChoice) => {
  try {
    if (chat_id === null) {
      ui_store.update((state) => ({ ...state, new_chat_pro: choice.pro, new_chat_tier: choice.tier ?? null }));
    } else {
      await set_chat_choice(chat_id, choice);
    }
    await update_settings({ model: choice.model, effort: choice.effort, major: has_major(choice) });
  } catch (error) {
    console.error(`[models] saving the model choice ${choice.model} for chat ${chat_id ?? "new"} failed`, error);
  }
};

export const toggled_major = (choice: ModelChoice): ModelChoice => {
  const { major, ...rest } = choice;
  return major ? rest : { ...rest, major: true };
};

export const toggle_major = (chat_id: string | null) => {
  const choice = choice_for(chat_id);
  if (choice) {
    void set_choice(chat_id, toggled_major(choice));
  }
};

export const toggle_pro = (chat_id: string | null) => {
  const choice = choice_for(chat_id);
  if (choice) {
    void set_choice(chat_id, { ...choice, pro: !choice.pro });
  }
};

export const toggled_tier = (choice: ModelChoice, tier: SpeedTier): ModelChoice => {
  const { tier: current, ...rest } = choice;
  return current === tier ? rest : { ...rest, tier };
};

export const toggle_tier = (chat_id: string | null, tier: SpeedTier) => {
  const choice = choice_for(chat_id);
  if (choice) {
    void set_choice(chat_id, toggled_tier(choice, tier));
  }
};
