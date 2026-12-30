import { context_setting, with_compact_percent, with_context_limit, type ModelEntry } from "../../shared/models.ts";
import type { ModelContext, ProjectEntry, SecretName, SettingsPatch, SettingsView } from "../../shared/settings.ts";
import { api } from "../api/bridge.ts";
import { set_language } from "../i18n/index.ts";
import { set_accent } from "./accent.ts";
import { create_store } from "./create-store.ts";
import { apply_settings_patch } from "./settings-patch.ts";
import { ui_store } from "./ui.ts";

export const settings_store = create_store<SettingsView | null>(null);

let latest_request = 0;
let pending_requests = 0;
let latest_load = 0;
let pending_view: SettingsView | null = null;
let needs_reload = false;

export const reload_settings = async () => {
  if (pending_requests) {
    needs_reload = true;
    return;
  }
  const load = ++latest_load;
  try {
    const view = await api.invoke("settings:get");
    if (load === latest_load) settings_store.set(view);
  } catch (error) {
    console.error("[settings] settings:get failed", error);
  }
};

const set_model_context = async (model_id: string, next: ModelContext): Promise<void> => {
  await update_settings({ model_context: { ...(settings_store.get()?.model_context ?? {}), [model_id]: next } });
};

const model_setting = (model: ModelEntry): ModelContext | undefined => context_setting(model, settings_store.get()?.model_context[model.id]);

export const set_auto_compact = (model: ModelEntry, percent: number) => set_model_context(model.id, with_compact_percent(model_setting(model), percent));

export const set_context_limit = (model: ModelEntry, limit: number | null) => set_model_context(model.id, with_context_limit(model, model_setting(model), limit));

export const update_settings = async (patch: SettingsPatch) => {
  const current = settings_store.get();
  if (current) {
    settings_store.set(apply_settings_patch(current, patch));
  }
  const request = ++latest_request;
  latest_load += 1;
  pending_requests += 1;
  try {
    const view = await api.invoke("settings:update", patch);
    if (request === latest_request) {
      if (pending_view && JSON.stringify(view) !== JSON.stringify(pending_view)) {
        needs_reload = true;
      } else {
        settings_store.set(view);
      }
    }
    return true;
  } catch (error) {
    console.error("[settings] settings:update failed", Object.keys(patch), error);
    needs_reload = true;
    return false;
  } finally {
    pending_requests -= 1;
    if (pending_requests === 0) {
      const refresh = needs_reload || request !== latest_request && pending_view !== null;
      pending_view = null;
      needs_reload = false;
      if (refresh) await reload_settings();
    }
  }
};

export const apply_settings_reply = async (reply: Promise<SettingsView>) => {
  const load = ++latest_load;
  const view = await reply;
  if (pending_requests) needs_reload = true;
  else if (load === latest_load) settings_store.set(view);
};

export const set_secret = (name: SecretName, value: string) => apply_settings_reply(api.invoke("settings:set_secret", name, value));

const follow_selected_project = (before: ProjectEntry[], after: ProjectEntry[]) => {
  const { project_path: selected, active_chat_id } = ui_store.get();
  const old = before.find((entry) => entry.path === selected);
  if (!old || after.some((entry) => entry.path === selected)) {
    return;
  }
  const moved = old.folder_id ? after.find((entry) => entry.folder_id === old.folder_id) : undefined;
  if (moved) {
    ui_store.update((state) => ({ ...state, project_path: moved.path }));
  } else if (active_chat_id === null) {
    ui_store.update((state) => ({ ...state, project_path: "" }));
  }
};

export const init_settings = (): (() => void) => {
  void reload_settings();
  let projects = settings_store.get()?.projects ?? [];
  const stop_language = settings_store.subscribe(() => {
    const view = settings_store.get();
    if (view) {
      set_language(view.language);
      set_accent(view.accent_color);
      follow_selected_project(projects, view.projects);
      projects = view.projects;
    }
  });
  const stop_changes = api.on("settings:changed", (view) => {
    latest_load += 1;
    if (pending_requests) {
      pending_view = view;
    } else {
      settings_store.set(view);
    }
  });
  return () => {
    stop_language();
    stop_changes();
  };
};
