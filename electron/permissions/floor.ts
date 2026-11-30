import path from "node:path";
import {
  app_reason,
  app_write_reason,
  cipher_reason,
  delete_names,
  dotnet_delete,
  format_reason,
  hits_app,
  hklm_reason,
  is_system_glob,
  is_system_path,
  partition_reason,
  shadow_reason,
  system_delete_reason,
  system_variable_reason,
  type FloorScope,
} from "./floor-shared.ts";
import { posix_floor_reason } from "./floor-posix.ts";
import { assignment, command_of, expand, joined_literal, literal, resolve_target, unexplained, uses_app_variable, variable_use, type Command, type Walk } from "./floor-targets.ts";
import { writes_into_app } from "./floor-writes.ts";
import { resolved_floor, type FloorAnalysis } from "./resolved-floor.ts";
import { literal_view } from "./floor-quotes.ts";
import { flag_name, is_flag, move_sources } from "./powershell-move.ts";
import { shell_words, type Word } from "./shell-words.ts";
import { quote_of, split_pipelines, split_statements, statement_parts, type Dialect, type StatementElement } from "./statements.ts";

export type { FloorScope } from "./floor-shared.ts";

const delete_verb = new RegExp(String.raw`(?:^|[\s;(&{|])(?:${delete_names})(?=\s|$)`, "i");

const removal_verb = new RegExp(`^(?:${delete_names}|move-item|mi|mv|move|rename-item|rni|ren)$`, "i");

const listing_verb = /^(?:get-childitem|gci|ls|dir|get-item|gi)$/i;

const pass_through_verb = /^(?:where-object|where|\?|select-object|select|sort-object|sort)$/i;

const each_verb = /^(?:foreach-object|%|foreach)$/i;

const pipeline_item = /\$(?:_|psitem)\b/i;

const loop_header = /^\s*\$([a-z_]\w*)\s+in\s+([\s\S]+)$/i;

const location_verb = /^(?:cd|chdir|set-location|sl|push-location|pushd)$/i;

export const deletes = (statement: string) => delete_verb.test(statement) || dotnet_delete.test(statement);

const touches_system_path = (statement: string) => is_system_path(statement) || is_system_path(joined_literal(statement));

const statement_reason = (statement: string, system_variables: Set<string>, bare: string): string => {
  if (/(?:^|\s)(diskpart|bcdedit)(?:\.exe)?(?=\s|$)/i.test(bare)) {
    return partition_reason;
  }
  if (/\b(clear-disk|format-volume|initialize-disk|reset-physicaldisk)\b/i.test(bare)) {
    return "a disk-wiping cmdlet (Clear-Disk / Format-Volume / Initialize-Disk / Reset-PhysicalDisk)";
  }
  if (/(?:^|\s)format(?:\.com)?\s+(?:\/\S+\s+)*[a-z]:/i.test(bare)) {
    return format_reason;
  }
  if (/\bvssadmin(?:\.exe)?\s+delete\s+shadows\b/i.test(bare) || /\bwmic(?:\.exe)?\s+shadowcopy\s+delete\b/i.test(bare)) {
    return shadow_reason;
  }
  if (/\bcipher(?:\.exe)?\s+\/w\b/i.test(bare)) {
    return cipher_reason;
  }
  const removing = deletes(bare);
  const reg_delete = /\breg(?:\.exe)?\s+delete\b/i.test(bare);
  if (!removing && !reg_delete) {
    return "";
  }
  if (removing && touches_system_path(statement)) {
    return system_delete_reason;
  }
  if (removing && [...statement.matchAll(variable_use)].some((match) => system_variables.has((match[1] ?? "").toLowerCase()))) {
    return system_variable_reason;
  }
  if (reg_delete && /\b(hklm|hkey_local_machine)\b/i.test(statement)) {
    return hklm_reason;
  }
  if (removing && /\bhklm:/i.test(statement)) {
    return hklm_reason;
  }
  return "";
};

const system_path_variables = (statements: string[]) => {
  const names = new Set<string>();
  for (const statement of statements) {
    const match = assignment.exec(statement);
    if (match && touches_system_path(match[2] ?? "")) {
      names.add((match[1] ?? "").toLowerCase());
    }
  }
  return names;
};

const moved_location = (args: Word[], walk: Walk): string | null => {
  const targets = args.filter((word) => !is_flag(word));
  if (!targets.length) {
    return walk.location;
  }
  const text = targets.length === 1 && targets[0] ? literal(targets[0]) : null;
  return text === null ? null : resolve_target(text, walk);
};

const literal_hits = (word: Word, walk: Walk, ancestors: boolean): boolean => {
  const text = is_flag(word) ? null : literal(word);
  return text !== null && hits_app(resolve_target(text, walk), walk.scope, ancestors);
};

const app_arguments = (text: string, args: Word[], walk: Walk, ancestors = false): boolean =>
  args.some((word) => literal_hits(word, walk, ancestors)) || uses_app_variable(text, walk) || unexplained(text, walk);

const system_arguments = (args: Word[], walk: Walk, wildcards = true): boolean => {
  const exact = args.some((word) => {
    const name = flag_name(word);
    return Boolean(name) && ("literalpath".startsWith(name) || name === "lp" || name === "pspath");
  });
  return args.filter((word) => !is_flag(word)).map(literal).some((text) => {
    const target = text === null ? "" : resolve_target(text, walk) ?? "";
    return is_system_path(target) || (wildcards && !exact && is_system_glob(target));
  });
};

const removes = (command: Command) => removal_verb.test(command.verb) || command.text.search(dotnet_delete) === 0;

const removes_each_item = (text: string) =>
  split_statements(text).some((statement) => {
    const command = command_of(statement);
    return removes(command) && pipeline_item.test(command.text);
  });

const value_expression = (text: string) => quote_of(text[0]) !== "" || /^[$@(]/.test(text);

const app_source = (command: Command, walk: Walk): boolean => {
  if (listing_verb.test(command.verb)) {
    const children = /^(?:get-childitem|gci|ls|dir)$/i.test(command.verb);
    const files = command.args.some((word) => /^-file$/i.test(word.raw));
    const recursive = command.args.some((word) => /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?$/i.test(word.raw));
    return app_arguments(command.text, command.args, walk, !children || !files || recursive);
  }
  if (/^(?:write-output|echo)$/i.test(command.verb)) return app_arguments(command.text, command.args, walk, true);
  return value_expression(command.text) && app_arguments(command.text, command.words, walk, true);
};

const carried_reason = (command: Command, walk: Walk, carries: string): string => {
  if (pass_through_verb.test(command.verb)) return carries;
  if (app_source(command, walk)) return app_reason;
  if (!(listing_verb.test(command.verb) || /^(?:write-output|echo)$/i.test(command.verb) || value_expression(command.text))) return "";
  const targets = value_expression(command.text) ? command.words : command.args;
  return system_arguments(targets, walk) ? system_delete_reason : "";
};

const feeds_removal = (elements: StatementElement[], walk: Walk, commands: Command[]): string => {
  let carries = "";
  for (const element of elements) {
    const command = command_of(element.text);
    commands.push(command);
    if (carries && (removes(command) || (each_verb.test(command.verb) && removes_each_item(command.text)))) {
      return carries;
    }
    carries = carried_reason(command, walk, carries);
  }
  return "";
};

const track_assignment = (name: string, value: string, walk: Walk): void => {
  const words = shell_words(value, "powershell");
  const text = words.length === 1 && words[0] ? literal(words[0]) : null;
  const expanded = text === null ? null : expand(text, walk.variables);
  if (expanded === null) {
    walk.variables.delete(name);
  } else {
    walk.variables.set(name, expanded);
  }
  if (unexplained(value, walk)) {
    walk.app_variables.add(name);
  } else {
    walk.app_variables.delete(name);
  }
};

const track_loop = (command: Command, walk: Walk): void => {
  const header = command.verb.toLowerCase() === "foreach" ? command.args[0]?.pieces[0] : undefined;
  const loop = header?.kind === "group" && header.open === "(" ? loop_header.exec(header.text) : null;
  if (loop) {
    track_assignment((loop[1] ?? "").toLowerCase(), (loop[2] ?? "").trim(), walk);
  }
};

const walk_floor_reason = (statements: string[], pipelines: string[], scope: FloorScope): string => {
  for (const sequence of [statements, pipelines]) {
    const walk: Walk = { scope, location: scope.cwd ? path.win32.resolve(scope.cwd) : null, variables: new Map(), app_variables: new Set() };
    for (const pipeline of sequence) {
      for (const part of statement_parts(pipeline)) {
        const commands: Command[] = [];
        const feed = feeds_removal(part.elements, walk, commands);
        if (feed) return feed;
        for (const [index, element] of part.elements.entries()) {
          const current = commands[index];
          if (location_verb.test(current.verb)) {
            walk.location = moved_location(current.args, walk);
            continue;
          }
          const moving_parent = /^(?:move-item|mi|mv|move|rename-item|rni|ren)$/i.test(current.verb) && move_sources(current.args).some((word) => literal_hits(word, walk, true));
          const method = current.text.search(dotnet_delete) === 0 ? current.args[0]?.pieces[0] : undefined;
          const targets = method?.kind === "group" ? shell_words(method.text, "powershell").slice(0, 1) : current.args;
          const system_target = system_arguments(targets, walk, !method);
          if ((delete_verb.test(current.verb) || dotnet_delete.test(current.text)) && system_target) return system_delete_reason;
          if (removes(current) && (moving_parent || app_arguments(current.text, targets, walk, delete_verb.test(current.verb) || dotnet_delete.test(current.text)))) return app_reason;
          if (scope.guard_writes && writes_into_app(current, walk)) return app_write_reason;
          const assigned = assignment.exec(element.text);
          if (assigned) {
            track_assignment((assigned[1] ?? "").toLowerCase(), (assigned[2] ?? "").trim(), walk);
          }
          track_loop(current, walk);
        }
      }
    }
  }
  return "";
};

const bash_head = /(?:^|[\\/])(?:bash|sh|dash)(?:\.exe)?$/i;

const combined_c = /^-[a-z]*c$/i;

const posix_launch_payloads = (statements: string[]): string[] => {
  const payloads: string[] = [];
  for (const statement of statements) {
    const words = shell_words(statement, "powershell");
    const at = words[0]?.raw === "&" ? 1 : 0;
    const head = words[at] ? literal(words[at] as Word) : null;
    if (!head || !bash_head.test(head)) {
      continue;
    }
    const rest = words.slice(at + 1);
    const flag = rest.findIndex((word) => combined_c.test(word.raw));
    const payload = flag >= 0 ? rest[flag + 1] : undefined;
    const text = payload ? literal(payload) : null;
    if (text) {
      payloads.push(text);
    }
  }
  return payloads;
};

const feeder_source = (command: Command): string | null => {
  if (/^(?:echo|write-output|write-host|printf)$/i.test(command.verb)) {
    const parts = command.args.filter((word) => !is_flag(word)).map(literal).filter((value): value is string => value !== null);
    return parts.length ? parts.join(" ") : null;
  }
  const only = command.words.length === 1 ? command.words[0] : undefined;
  return only ? literal(only) : null;
};

const piped_bash_payloads = (pipelines: string[]): string[] => {
  const payloads: string[] = [];
  for (const pipeline of pipelines) {
    for (const part of statement_parts(pipeline)) {
      for (let sink = 1; sink < part.elements.length; sink += 1) {
        const target = command_of((part.elements[sink] as StatementElement).text);
        if (!bash_head.test(target.verb) || target.args.some((word) => combined_c.test(word.raw))) continue;
        for (let source = 0; source < sink; source += 1) {
          const text = feeder_source(command_of((part.elements[source] as StatementElement).text));
          if (text) payloads.push(text);
        }
      }
    }
  }
  return payloads;
};

const powershell_floor_reason = (command: string, scope: FloorScope): string => {
  const statements = split_statements(String(command || ""));
  const system_variables = system_path_variables(statements);
  const literal_text = literal_view(String(command || ""), "powershell");
  for (const statement of statements) {
    const reason = statement_reason(statement, system_variables, literal_text(statement));
    if (reason) {
      return reason;
    }
  }
  const pipelines = split_pipelines(String(command || ""));
  const piped_delete = pipelines.some(
    (pipeline) => pipeline.includes("|") && deletes(pipeline) && touches_system_path(pipeline),
  );
  if (piped_delete) {
    return `${system_delete_reason} through a pipeline`;
  }
  const launched = [...posix_launch_payloads(statements), ...piped_bash_payloads(pipelines)];
  const nested = launched.map((payload) => posix_floor_reason(payload, scope, powershell_floor_reason)).find(Boolean);
  if (nested) {
    return nested;
  }
  return walk_floor_reason(statements, pipelines, scope);
};

export const command_floor = (command: string, scope: FloorScope, dialect: Dialect = "powershell"): FloorAnalysis => {
  const reason = dialect === "posix"
    ? posix_floor_reason(String(command || ""), scope, powershell_floor_reason)
    : powershell_floor_reason(command, scope);
  return reason ? { reason, uncertain: false } : resolved_floor(command, scope, dialect, powershell_floor_reason);
};

export const floor_reason = (command: string, scope: FloorScope, dialect: Dialect = "powershell"): string => command_floor(command, scope, dialect).reason;
