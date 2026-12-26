import type { SpeedTier } from "../../shared/models.ts";
import { create_store } from "./create-store.ts";
import { layout_store } from "./layout.ts";

export type DockKind = "terminal" | "browser" | "background" | "artifacts" | "files";

export type TaskSection = "running" | "finished";

export type DockState = { kind: DockKind | null; width: number; expanded: boolean };

export type SidebarView = "lists" | "activity";

export type UiState = {
  sidebar_collapsed: boolean;
  sidebar_view: SidebarView;
  active_chat_id: string | null;
  project_path: string;
  dock: DockState;
  settings_open: boolean;
  settings_section: string;
  search_open: boolean;
  scheduled_open: boolean;
  collapsed_projects: string[];
  collapsed_task_sections: TaskSection[];
  new_chat_pro: boolean;
  new_chat_tier: SpeedTier | null;
};

export const dock_min_width = 320;

const active_chat_key = "vx:active-chat";
const collapsed_projects_key = "vx:collapsed-projects";
const collapsed_task_sections_key = "vx:collapsed-task-sections";

const is_task_section = (entry: string): entry is TaskSection => entry === "running" || entry === "finished";

const read_storage = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.error(`[ui] reading ${key} from localStorage failed`, error);
    return null;
  }
};

const write_storage = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, value);
  } catch (error) {
    console.error(`[ui] writing ${key} to localStorage failed`, error);
  }
};

const remembered_strings = (key: string): string[] => {
  const raw = read_storage(key);
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch (error) {
    console.error(`[ui] parsing ${key} failed for value`, raw, error);
    return [];
  }
};

export const max_dock_width = () =>Math.max(dock_min_width, Math.round(window.innerWidth * 0.7));

export const clamp_dock_width = (width: number) => Math.min(max_dock_width(), Math.max(dock_min_width, Math.round(width)));

export const ui_store = create_store<UiState>({
  sidebar_collapsed: layout_store.get().drawer,
  sidebar_view: "lists",
  active_chat_id: read_storage(active_chat_key),
  project_path: "",
  dock: { kind: null, width: clamp_dock_width(window.innerWidth * 0.42), expanded: false },
  settings_open: false,
  settings_section: "general",
  search_open: false,
  scheduled_open: false,
  collapsed_projects: remembered_strings(collapsed_projects_key),
  collapsed_task_sections: [...remembered_strings(collapsed_task_sections_key).filter((entry): entry is TaskSection => is_task_section(entry) && entry !== "finished"), "finished"],
  new_chat_pro: false,
  new_chat_tier: null,
});

const collapsed_after_choice = (collapsed: boolean) => collapsed || layout_store.get().drawer;

export const set_sidebar_collapsed = (collapsed: boolean) => ui_store.update((state) => ({ ...state, sidebar_collapsed: collapsed }));

export const toggle_sidebar = () => set_sidebar_collapsed(!ui_store.get().sidebar_collapsed);

export const toggle_activity_view = () =>
  ui_store.update((state) =>
    state.sidebar_collapsed
      ? { ...state, sidebar_collapsed: false, sidebar_view: "activity" }
      : { ...state, sidebar_view: state.sidebar_view === "activity" ? "lists" : "activity" },
  );

export const open_chat = (chat_id: string, project_path: string) => {
  write_storage(active_chat_key, chat_id);
  ui_store.update((state) => ({
    ...state,
    active_chat_id: chat_id,
    project_path,
    settings_open: false,
    search_open: false,
    scheduled_open: false,
    sidebar_collapsed: collapsed_after_choice(state.sidebar_collapsed),
  }));
};

export const on_active_chat = (listener: (chat_id: string | null) => void): (() => void) => {
  let current = ui_store.get().active_chat_id;
  listener(current);
  return ui_store.subscribe(() => {
    const next = ui_store.get().active_chat_id;
    if (next !== current) {
      current = next;
      listener(next);
    }
  });
};

export const start_new_chat = (project_path: string) => {
  write_storage(active_chat_key, null);
  ui_store.update((state) => ({
    ...state,
    active_chat_id: null,
    project_path,
    settings_open: false,
    search_open: false,
    scheduled_open: false,
    new_chat_pro: false,
    new_chat_tier: null,
    sidebar_collapsed: collapsed_after_choice(state.sidebar_collapsed),
  }));
};

export const open_scheduled = () =>
  ui_store.update((state) => ({
    ...state,
    active_chat_id: null,
    settings_open: false,
    search_open: false,
    scheduled_open: true,
    sidebar_collapsed: collapsed_after_choice(state.sidebar_collapsed),
  }));

export const toggle_dock = (kind: DockKind) =>
  ui_store.update((state) => ({
    ...state,
    settings_open: false,
    dock: { ...state.dock, kind: state.settings_open || state.dock.kind !== kind ? kind : null, expanded: false },
  }));

export const open_dock = (kind: DockKind) =>
  ui_store.update((state) => ({
    ...state,
    settings_open: false,
    dock: { ...state.dock, kind, expanded: state.dock.kind === kind && state.dock.expanded },
  }));

export const close_dock = () => ui_store.update((state) => ({ ...state, dock: { ...state.dock, kind: null, expanded: false } }));

export const set_dock_width = (width: number) =>
  ui_store.update((state) => ({ ...state, dock: { ...state.dock, width: clamp_dock_width(width), expanded: false } }));

export const toggle_dock_expanded = () => ui_store.update((state) => ({ ...state, dock: { ...state.dock, expanded: !state.dock.expanded } }));

export const open_settings = (section?: string) =>
  ui_store.update((state) => ({
    ...state,
    settings_open: true,
    search_open: false,
    settings_section: section ?? state.settings_section,
    sidebar_collapsed: collapsed_after_choice(state.sidebar_collapsed),
  }));

export const select_settings_section = (section: string) => ui_store.update((state) => ({ ...state, settings_section: section }));

export const close_settings = () => ui_store.update((state) => ({ ...state, settings_open: false }));

export const open_search = () => ui_store.update((state) => ({ ...state, search_open: true, sidebar_collapsed: collapsed_after_choice(state.sidebar_collapsed) }));

export const close_search = () => ui_store.update((state) => ({ ...state, search_open: false }));

export const toggle_project_collapsed = (path: string) => {
  const current = ui_store.get().collapsed_projects;
  const next = current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path];
  write_storage(collapsed_projects_key, JSON.stringify(next));
  ui_store.update((state) => ({ ...state, collapsed_projects: next }));
};

export const toggle_task_section = (section: TaskSection) => {
  const current = ui_store.get().collapsed_task_sections;
  const next = current.includes(section) ? current.filter((entry) => entry !== section) : [...current, section];
  write_storage(collapsed_task_sections_key, JSON.stringify(next));
  ui_store.update((state) => ({ ...state, collapsed_task_sections: next }));
};
