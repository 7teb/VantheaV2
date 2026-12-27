import type { ProjectEntry, SecretName, Settings, SettingsPatch, SettingsView } from "../../shared/settings.ts";
import { drop_project_hooks, rekey_project_hooks } from "../hooks/scope.ts";
import { as_record, as_string } from "../storage/coerce.ts";
import { keep_corrupt, read_json, write_json } from "../storage/json-file.ts";
import { folder_name, path_key } from "../storage/paths.ts";
import type { SecretCodec } from "../storage/secrets.ts";
import { convert_legacy_settings } from "./legacy.ts";
import { default_settings, merge_settings, normalize_settings, project_name } from "./validate.ts";

export type SettingsFiles = { settings: string; secrets: string; legacy_settings: string };

export type SettingsInit = { files: SettingsFiles; codec: SecretCodec; on_change: (view: SettingsView) => void };

type InternalSecretName = "remote_token" | "chatgpt_session";

type Ciphers = Record<SecretName | InternalSecretName, string | null>;

export const secret_names: readonly SecretName[] = ["openrouter", "tavily"];

let files: SettingsFiles | null = null;
let codec: SecretCodec | null = null;
let on_change: (view: SettingsView) => void = () => undefined;
let current: Settings = default_settings();
let unsaved = false;
const empty_ciphers: Ciphers = { openrouter: null, tavily: null, remote_token: null, chatgpt_session: null };
let ciphers: Ciphers = empty_ciphers;
const decrypted = new Map<SecretName | InternalSecretName, string>();
const change_listeners = new Set<(view: SettingsView) => void>();

const settings_files = (): SettingsFiles => {
  if (!files) {
    throw new Error("settings used before init_settings");
  }
  return files;
};

const parse_ciphers = (value: unknown): Ciphers => {
  const raw = as_record(value);
  return {
    openrouter: as_string(raw.openrouter) || null,
    tavily: as_string(raw.tavily) || null,
    remote_token: as_string(raw.remote_token) || null,
    chatgpt_session: as_string(raw.chatgpt_session) || null,
  };
};

const load_ciphers = async (file: string, legacy: Record<SecretName, string | null> | null): Promise<Ciphers> => {
  const stored = await read_json(file);
  if (stored.status === "ok") {
    return parse_ciphers(stored.value);
  }
  if (stored.status === "corrupt") {
    console.error(`[settings] ${file} is not valid JSON (${stored.error}), keeping a copy at ${await keep_corrupt(file)}`);
    return empty_ciphers;
  }
  if (!legacy) {
    return empty_ciphers;
  }
  await write_json(file, { version: 1, ...legacy });
  return { ...empty_ciphers, ...legacy };
};

const load_legacy = async (file: string) => {
  const legacy = await read_json(file);
  if (legacy.status === "missing") {
    return null;
  }
  if (legacy.status === "corrupt") {
    console.error(`[settings] legacy ${file} is not valid JSON (${legacy.error}), starting from defaults`);
    return null;
  }
  return convert_legacy_settings(legacy.value);
};

export const init_settings = async (options: SettingsInit) => {
  unsaved = false;
  files = options.files;
  codec = options.codec;
  on_change = options.on_change;
  decrypted.clear();
  const stored = await read_json(files.settings);
  if (stored.status === "ok") {
    current = normalize_settings(stored.value, default_settings());
    ciphers = await load_ciphers(files.secrets, null);
    return;
  }
  if (stored.status === "corrupt") {
    console.error(`[settings] ${files.settings} is not valid JSON (${stored.error}), keeping a copy at ${await keep_corrupt(files.settings)}`);
  }
  const legacy = stored.status === "missing" ? await load_legacy(files.legacy_settings) : null;
  current = legacy?.settings ?? default_settings();
  ciphers = await load_ciphers(files.secrets, legacy?.secrets ?? null);
  await write_json(files.settings, current);
};

export const get_settings = (): Settings => current;

export const on_settings_changed = (listener: (view: SettingsView) => void): (() => void) => {
  change_listeners.add(listener);
  return () => {
    change_listeners.delete(listener);
  };
};

const notify_change = (view: SettingsView) => {
  on_change(view);
  for (const listener of [...change_listeners]) {
    try {
      listener(view);
    } catch (error) {
      console.error("[settings] a settings change listener failed:", error);
    }
  }
};

const read_cipher = (name: SecretName | InternalSecretName): string => {
  const cached = decrypted.get(name);
  if (cached !== undefined) {
    return cached;
  }
  const cipher = ciphers[name];
  if (!cipher || !codec) {
    return "";
  }
  try {
    const plain = codec.decrypt(cipher);
    decrypted.set(name, plain);
    return plain;
  } catch (error) {
    console.error(`[settings] decrypting the stored ${name} key failed, treating it as missing:`, error);
    decrypted.set(name, "");
    return "";
  }
};

export const get_secret = (name: SecretName): string => read_cipher(name);

export const get_internal_secret = (name: InternalSecretName): string => read_cipher(name);

export const secret_storage_available = (): boolean => Boolean(codec?.available());

export const settings_view = (): SettingsView => ({
  ...current,
  secrets: { openrouter: Boolean(get_secret("openrouter")), tavily: Boolean(get_secret("tavily")) },
});

export const update_settings = async (patch: SettingsPatch | Record<string, unknown>): Promise<SettingsView> => {
  const next = merge_settings(current, patch);
  if (!unsaved && JSON.stringify(next) === JSON.stringify(current)) {
    return settings_view();
  }
  current = next;
  const view = settings_view();
  notify_change(view);
  unsaved = true;
  await write_json(settings_files().settings, current);
  unsaved = current !== next;
  return view;
};

const store_cipher = async (name: SecretName | InternalSecretName, value: string) => {
  if (!codec) {
    throw new Error("settings used before init_settings");
  }
  const plain = value.trim();
  const cipher = plain ? codec.encrypt(plain) : null;
  ciphers = { ...ciphers, [name]: cipher };
  decrypted.set(name, plain);
  await write_json(settings_files().secrets, { version: 1, ...ciphers });
};

export const set_internal_secret = (name: InternalSecretName, value: string): Promise<void> => store_cipher(name, value);

export const set_secret = async (name: SecretName, value: string): Promise<SettingsView> => {
  await store_cipher(name, value);
  const view = settings_view();
  notify_change(view);
  return view;
};

const same_project = (a: string, b: string) => path_key(a) === path_key(b);

export const find_project = (project_path: string): ProjectEntry | null =>
  current.projects.find((entry) => same_project(entry.path, project_path)) ?? null;

export const add_project = async (project_path: string, folder_id: string): Promise<ProjectEntry> => {
  const entry = { ...(find_project(project_path) ?? { path: project_path, name: project_name("", project_path), pinned: false }), folder_id };
  await update_settings({ projects: [entry, ...current.projects.filter((item) => !same_project(item.path, project_path))] });
  return entry;
};

export const set_project_folder = async (project_path: string, folder: { path: string; folder_id: string }): Promise<SettingsView> => {
  const existing = find_project(project_path);
  if (!existing) {
    throw new Error(`project ${project_path} is not in the project list`);
  }
  const default_name = existing.name === folder_name(existing.path);
  const next: ProjectEntry = { ...existing, ...folder, name: default_name ? folder_name(folder.path) : existing.name };
  return update_settings({ projects: current.projects.map((item) => (item === existing ? next : item)), hooks: rekey_project_hooks(current.hooks, existing.path, next.path) });
};

export const update_project = async (project_path: string, patch: { name?: string; pinned?: boolean }): Promise<SettingsView> => {
  const existing = find_project(project_path);
  if (!existing) {
    throw new Error(`project ${project_path} is not in the project list`);
  }
  const next: ProjectEntry = {
    ...existing,
    name: patch.name === undefined ? existing.name : project_name(patch.name, existing.path),
    pinned: patch.pinned === undefined ? existing.pinned : patch.pinned,
  };
  return update_settings({ projects: current.projects.map((item) => (item === existing ? next : item)) });
};

export const remove_project = async (project_path: string): Promise<SettingsView> =>
  update_settings({ projects: current.projects.filter((item) => !same_project(item.path, project_path)), hooks: drop_project_hooks(current.hooks, project_path) });
