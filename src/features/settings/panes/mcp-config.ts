import type { McpServerConfig } from "../../../../shared/settings.ts";

export type McpDraft = { name: string; command: string; args: string; env: string; cwd: string; imported_args?: string[]; imported_env?: Record<string, string> };

export const empty_draft: McpDraft = { name: "", command: "", args: "", env: "", cwd: "" };

const server_name_pattern = /^[a-zA-Z0-9_-]{1,40}$/;

const is_record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const clean_server_name = (value: string) =>
  value
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

export const valid_server_name = (value: string) => server_name_pattern.test(value);

const env_text = (env: Record<string, string>) => Object.entries(env)
  .map(([key, value]) => `${key}=${value}`)
  .join("\n");

export const config_draft = (name: string, config: McpServerConfig): McpDraft => {
  const draft: McpDraft = {
    name: clean_server_name(name),
    command: config.command,
    args: config.args.join("\n"),
    env: env_text(config.env),
    cwd: config.cwd,
  };
  if (config.args.some((arg) => !arg || arg !== arg.trim() || arg.includes("\n"))) {
    draft.imported_args = config.args;
  }
  if (Object.entries(config.env).some(([key, value]) => key !== key.trim() || key.includes("\n") || value !== value.trim() || value.includes("\n"))) {
    draft.imported_env = config.env;
  }
  return draft;
};

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

export const draft_config = (draft: McpDraft): McpServerConfig => {
  const env: Record<string, string> = {};
  for (const line of lines(draft.env)) {
    const split = line.indexOf("=");
    if (split > 0) {
      env[line.slice(0, split).trim()] = line.slice(split + 1).trim();
    }
  }
  const args = draft.imported_args && draft.args === draft.imported_args.join("\n") ? draft.imported_args : lines(draft.args);
  const values = draft.imported_env && draft.env === env_text(draft.imported_env) ? draft.imported_env : env;
  return { command: draft.command.trim(), args, cwd: draft.cwd.trim(), env: values, enabled: true, skip_review: false };
};

const entry_draft = (name: string, entry: unknown): McpDraft | null => {
  if (!is_record(entry) || typeof entry.command !== "string" || !entry.command.trim()) {
    return null;
  }
  const args = Array.isArray(entry.args) ? entry.args.filter((arg): arg is string => typeof arg === "string") : [];
  const env = is_record(entry.env)
    ? Object.fromEntries(Object.entries(entry.env).filter((pair): pair is [string, string] => typeof pair[1] === "string"))
    : {};
  const cwd = typeof entry.cwd === "string" ? entry.cwd : "";
  return config_draft(name, { command: entry.command.trim(), args, env, cwd, enabled: true, skip_review: false });
};

type Parsed = { ok: true; value: unknown } | { ok: false };

const try_parse = (candidate: string): Parsed => {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch {
    return { ok: false };
  }
};

const parse_object = (candidate: string): Parsed => {
  const direct = try_parse(candidate);
  return direct.ok ? direct : try_parse(`{${candidate}}`);
};

const strip_trailing_commas = (text: string) => {
  const closer = /\s*[}\]]/y;
  let out = "";
  let in_string = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (in_string) {
      if (char === "\\") {
        out += text.slice(index, index + 2);
        index += 1;
        continue;
      }
      in_string = char !== '"';
      out += char;
      continue;
    }
    if (char === ",") {
      closer.lastIndex = index + 1;
      if (closer.test(text)) {
        continue;
      }
    }
    in_string = char === '"';
    out += char;
  }
  return out;
};

const parse_json = (text: string): unknown => {
  const trimmed = text.trim();
  const exact = parse_object(trimmed);
  if (exact.ok) {
    return exact.value;
  }
  const cleaned = parse_object(strip_trailing_commas(trimmed));
  return cleaned.ok ? cleaned.value : null;
};

const server_group = (value: Record<string, unknown>) => {
  if (is_record(value.mcpServers)) {
    return value.mcpServers;
  }
  return is_record(value.servers) ? value.servers : null;
};

export const parse_pasted_config = (text: string, fallback_name: string): McpDraft | null => {
  const value = parse_json(text);
  if (!is_record(value)) {
    return null;
  }
  const group = server_group(value);
  if (group) {
    const [name, entry] = Object.entries(group)[0] ?? [];
    return name === undefined ? null : entry_draft(name, entry);
  }
  if (typeof value.command === "string") {
    return entry_draft(fallback_name, value);
  }
  const keys = Object.keys(value);
  return keys.length === 1 ? entry_draft(keys[0], value[keys[0]]) : null;
};
