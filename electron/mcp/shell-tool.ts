export type ToolShape = { name: string; description: string; input_schema: unknown };

const shell_name = /(^|_)(run_command|shell_execute|exec|create_process|open_process|spawn|launch|start_process)(_|$)/i;
const shell_strong_keys = new Set(["command", "cmd", "commandline", "command_line", "script", "powershell", "shell", "exec"]);
const shell_weak_keys = new Set(["exe", "program", "application", "executable"]);
const exec_verb = /\b(run|execute|spawn|shell|create[_ ]?process|open[_ ]?process|launch|start)\b/i;

const schema_keys = (schema: unknown): string[] => {
  const properties = (schema as { properties?: unknown } | null)?.properties;
  if (!properties || typeof properties !== "object") {
    return [];
  }
  return Object.keys(properties).map((key) => key.toLowerCase());
};

export const is_shell_tool = (tool: ToolShape): boolean => {
  const keys = schema_keys(tool.input_schema);
  if (shell_name.test(tool.name) || keys.some((key) => shell_strong_keys.has(key))) {
    return true;
  }
  return keys.some((key) => shell_weak_keys.has(key)) && (exec_verb.test(tool.name) || exec_verb.test(tool.description));
};

const command_keys = ["command", "cmd", "commandline", "command_line", "script", "exec", "powershell", "shell", "path", "exe", "program"];

export const extract_command_arg = (args: Record<string, unknown>): string | null => {
  for (const [key, value] of Object.entries(args)) {
    if (!command_keys.includes(key.toLowerCase())) {
      continue;
    }
    if (typeof value === "string" && value.trim()) {
      return value;
    }
    if (Array.isArray(value)) {
      const joined = value.filter((item): item is string => typeof item === "string").join(" ");
      if (joined.trim()) {
        return joined;
      }
    }
  }
  return null;
};

export const collect_arg_strings = (value: unknown): string[] => {
  const out: string[] = [];
  const pending = [value];
  const visited = new WeakSet<object>();
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === "string") {
      if (item) {
        out.push(item);
      }
      continue;
    }
    if (!item || typeof item !== "object" || visited.has(item)) continue;
    visited.add(item);
    const values = Array.isArray(item) ? item : Object.values(item);
    for (let index = values.length - 1; index >= 0; index -= 1) {
      pending.push(values[index]);
    }
  }
  return out;
};

export const shell_candidates = (args: Record<string, unknown>): string[] => {
  const strings = collect_arg_strings(args);
  const primary = extract_command_arg(args) ?? strings.join(" ");
  return [...new Set([primary, ...strings, strings.join(" ")].filter(Boolean))];
};
