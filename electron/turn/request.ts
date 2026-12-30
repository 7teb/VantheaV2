import type { SendRequest } from "../../shared/ipc/chats.ts";
import { catalog_choice, chat_choice, settings_choice, with_choice, type ModelChoice, type ModelEntry } from "../../shared/models.ts";
import { billing_catalog } from "../billing/catalog.ts";
import { claude_plan_serves } from "../billing/claude.ts";
import { get_chat } from "../chats/store.ts";
import type { WindowedModel } from "../context/window.ts";
import { model_catalog } from "../model/catalog-file.ts";
import { context_model } from "../settings/model-context.ts";
import { get_settings } from "../settings/store.ts";
import { run_options } from "./run-options.ts";

export const sized_model = (listed: ModelEntry): WindowedModel => ({ ...context_model(listed), window: listed.context_length });

export const agent_models = async (): Promise<WindowedModel[]> => (await billing_catalog()).models.map(sized_model);

export const turn_model = async (stored: ModelChoice): Promise<ModelEntry> => {
  const catalog = await billing_catalog();
  const choice = catalog_choice(catalog.models, stored);
  const listed = catalog.models.find((model) => model.id === choice.model);
  if (!listed) {
    throw new Error(`model ${choice.model} is not in the catalog`);
  }
  return with_choice(sized_model(listed), choice, catalog);
};

export const chat_request = async (chat_id: string): Promise<{ choice: ModelChoice; mode: SendRequest["mode"] }> => {
  const pinned = run_options(chat_id);
  if (pinned) {
    return { choice: pinned.choice, mode: pinned.mode };
  }
  const settings = get_settings();
  const chat = await get_chat(chat_id);
  return { choice: chat_choice(chat?.choice, chat?.messages, await model_catalog(), settings_choice(settings)), mode: settings.mode };
};

export const claude_plan_model = async (chat_id: string): Promise<ModelEntry | null> => {
  const model = await turn_model((await chat_request(chat_id)).choice);
  return claude_plan_serves(model) ? model : null;
};
