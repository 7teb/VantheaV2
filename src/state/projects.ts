import type { ProjectEntry } from "../../shared/settings.ts";
import { api } from "../api/bridge.ts";
import { apply_settings_reply, reload_settings } from "./settings.ts";
import { start_new_chat, ui_store } from "./ui.ts";

const adopt = async (entry: ProjectEntry | null, accept: () => boolean = () => true) => {
  if (!entry) {
    return;
  }
  if (accept()) {
    start_new_chat(entry.path);
  }
  await reload_settings();
};

export const choose_project = async (): Promise<ProjectEntry | null> => {
  const entry = await api.invoke("projects:choose");
  await adopt(entry);
  return entry;
};

export const pick_project_folder = () => api.invoke("projects:pick_folder");

export const create_project = async (name: string, folder: string | null, accept?: () => boolean) => {
  await adopt(await api.invoke("projects:create", { name, folder }), accept);
};

export const rename_project = async (path: string, name: string) => {
  await apply_settings_reply(api.invoke("projects:update", path, { name }));
};

export const set_project_pinned = async (path: string, pinned: boolean) => {
  await apply_settings_reply(api.invoke("projects:update", path, { pinned }));
};

export const remove_all_projects = async () => {
  await apply_settings_reply(api.invoke("projects:remove_all"));
};

export const remove_project = async (path: string) => {
  const was_selected = ui_store.get().project_path === path;
  await apply_settings_reply(api.invoke("projects:remove", path));
  const { project_path, active_chat_id } = ui_store.get();
  if (active_chat_id === null && (project_path === path || (was_selected && project_path === ""))) {
    start_new_chat("");
  }
};
