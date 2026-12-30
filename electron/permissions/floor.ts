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
  started_program_reason,
  system_delete_reason,
  system_variable_reason,
  wildcard_hits_app,
  type FloorScope,
  type Wildcards,
} from "./floor-shared.ts";
import { posix_floor_reason } from "./floor-posix.ts";
import { assignment, command_of, expand, joined_literal, literal, resolve_target, unexplained, uses_app_variable, variable_use, type Command, type Walk } from "./floor-targets.ts";
import { writes_into_app } from "./floor-writes.ts";
import { resolved_floor, type FloorAnalysis } from "./resolved-floor.ts";
import { literal_view } from "./floor-quotes.ts";
import { filters_files, flag_name, is_flag, literal_paths, move_sources, recurses, selects_files } from "./powershell-move.ts";
import { shell_words, type Word } from "./shell-words.ts";
import { plain_cmd } from "./cmd-text.ts";
import { quote_of, split_nested, split_statements, statement_parts, type Dialect, type NestedStatement, type StatementElement } from "./statements.ts";

export type { FloorScope } from "./floor-shared.ts";

const delete_verb = new RegExp(String.raw`(?:^|[\s;(&{|])(?:${delete_names})(?=\s|$)`, "i");

const removal_verb = new RegExp(`^(?:${delete_names}|move-item|mi|mv|move|rename-item|rni|ren)$`, "i");

const listing_verb = /^(?:get-childitem|gci|ls|dir|get-item|gi)$/i;

const pass_through_verb = /^(?:where-object|where|\?|select-object|select|sort-object|sort)$/i;

const each_verb = /^(?:foreach-object|%|foreach)$/i;

const pipeline_item = /\$(?:_|psitem)\b/i;

const loop_header = /^\s*\$([a-z_]\w*)\s+in\s+([\s\S]+)$/i;

const location_verb = /^(?:cd|chdir|set-location|sl|push-location|pushd)$/i;

const push_verb = /^(?:push-location|pushd)$/i;

const pop_verb = /^(?:pop-location|popd)$/i;

const start_verb = /^(?:start-process|saps|start)$/i;

const start_switch = /^-(?:wait|passthru|nonewwindow|usenewenvironment)$/i;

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

const at_here = (walk: Walk): Walk => ({ ...walk, location: walk.here });

const walk_locations = (command: Command, walk: Walk): boolean => {
  if (pop_verb.test(command.verb) && walk.stack.length) walk.here = walk.stack.pop() ?? null;
  if (!location_verb.test(command.verb)) return false;
  if (push_verb.test(command.verb)) walk.stack.push(walk.here);
  walk.here = moved_location(command.args, at_here(walk));
  walk.location = moved_location(command.args, walk);
  return true;
};

const started_file = (command: Command): Word | undefined => {
  const named = command.args.findIndex((word) => flag_name(word) !== "" && "filepath".startsWith(flag_name(word)));
  if (named >= 0) return command.args[named + 1];
  return command.args.find((word, index) => {
    const before = command.args[index - 1];
    return !is_flag(word) && literal(word) !== "" && (!before || !is_flag(before) || start_switch.test(before.raw));
  });
};

const quoted = (word: Word | undefined): boolean => word?.pieces[0]?.kind === "text" && word.pieces[0].quote !== "none";

const cmd_started = (args: Word[]): Word[] => {
  const title = args.find(quoted);
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index] as Word;
    if (word === title) continue;
    if (!word.raw.startsWith("/")) return title ? [title, word] : [word];
    if (/^\/(?:d|node|affinity|machine)$/i.test(word.raw)) index += 1;
  }
  return title ? [title] : [];
};

const cmd_program_reason = (command: Command): string => {
  const [head, ...args] = command.words.slice(Math.max(command.words.findIndex((word) => !/^call$/i.test(word.raw)), 0));
  const program = head ? literal(head) : null;
  const started = /^start$/i.test(program ?? "") ? cmd_started(args).map(literal) : [program];
  return started.map((name) => started_program_reason(name ?? "", command.text)).find(Boolean) ?? "";
};

const program_reason = (command: Command): string => {
  if (start_verb.test(command.verb)) {
    const file = started_file(command);
    return started_program_reason((file && literal(file)) ?? "", command.text);
  }
  return quoted(command.words[0]) ? "" : started_program_reason(command.verb, command.text);
};

const literal_hits = (word: Word, walk: Walk, ancestors: boolean, wildcards: Wildcards | null): boolean => {
  const text = is_flag(word) ? null : literal(word);
  if (text === null) return false;
  return hits_app(resolve_target(text, walk), walk.scope, ancestors) || (wildcards !== null && wildcard_hits_app(resolve_target(text, at_here(walk)), walk.scope, wildcards));
};

const app_arguments = (text: string, args: Word[], walk: Walk, ancestors = false, wildcards: Wildcards | null = null): boolean =>
  args.some((word) => literal_hits(word, walk, ancestors, wildcards)) || uses_app_variable(text, walk) || unexplained(text, walk);

const wildcards_of = (args: Word[], folders: boolean): Wildcards | null => (literal_paths(args) ? null : { folders, posix: false });

const system_arguments = (args: Word[], walk: Walk, wildcards = true): boolean => {
  const exact = literal_paths(args);
  return args.filter((word) => !is_flag(word)).map(literal).some((text) => {
    const target = text === null ? "" : resolve_target(text, walk) ?? "";
    return is_system_path(target) || (wildcards && !exact && is_system_glob(target));
  });
};

const removes = (command: Command) => removal_verb.test(command.verb) || command.text.search(dotnet_delete) === 0;

const removals_in = (command: Command): Command[] => {
  if (removes(command)) return [command];
  if (!each_verb.test(command.verb)) return [];
  return split_statements(command.text).map(command_of).filter((entry) => removes(entry) && pipeline_item.test(entry.text));
};

const removes_folders = (command: Command): boolean =>
  delete_verb.test(command.verb) ? recurses(command.args) : !/\bfile\]::delete/i.test(command.text);

const value_expression = (text: string) => quote_of(text[0]) !== "" || /^[$@(]/.test(text);

const app_source = (command: Command, walk: Walk, folders: boolean): boolean => {
  if (listing_verb.test(command.verb)) {
    const children = /^(?:get-childitem|gci|ls|dir)$/i.test(command.verb);
    const files = command.args.some((word) => /^-file$/i.test(word.raw));
    const recursive = recurses(command.args);
    const listed = recursive || (folders && !files && !selects_files(command.args));
    return app_arguments(command.text, command.args, walk, !children || !files || recursive, wildcards_of(command.args, listed));
  }
  const wildcards = { folders, posix: false };
  if (/^(?:write-output|echo)$/i.test(command.verb)) return app_arguments(command.text, command.args, walk, true, wildcards);
  return value_expression(command.text) && app_arguments(command.text, command.words, walk, true, wildcards);
};

const carried_reason = (command: Command, walk: Walk, carries: string, folders: boolean): string => {
  if (pass_through_verb.test(command.verb)) return carries;
  if (app_source(command, walk, folders)) return app_reason;
  if (!(listing_verb.test(command.verb) || /^(?:write-output|echo)$/i.test(command.verb) || value_expression(command.text))) return "";
  const targets = value_expression(command.text) ? command.words : command.args;
  return system_arguments(targets, walk) ? system_delete_reason : "";
};

const feeds_removal = (commands: Command[], walk: Walk): string => {
  if (commands.length < 2) return "";
  const removals = commands.map(removals_in);
  const files = commands.some((command) => /^(?:where-object|where|\?)$/i.test(command.verb) && filters_files(command.text));
  const folders = !files && removals.flat().some(removes_folders);
  let carries = "";
  for (const [index, command] of commands.entries()) {
    if (carries && removals[index]?.length) return carries;
    carries = carried_reason(command, walk, carries, folders);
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

const walk_floor_reason = (statements: NestedStatement[], pipelines: NestedStatement[], scope: FloorScope): string => {
  for (const sequence of [statements, pipelines]) {
    const start = scope.cwd ? path.win32.resolve(scope.cwd) : null;
    const walk: Walk = { scope, location: start, here: start, stack: [], cmd: false, variables: new Map(), app_variables: new Set() };
    const entered: Pick<Walk, "here" | "stack">[] = [];
    let parent = -1;
    for (const pipeline of sequence) {
      if (pipeline.parent !== parent) Object.assign(walk, entered[pipeline.parent]);
      parent = pipeline.parent;
      walk.cmd = pipeline.cmd;
      entered.push({ here: walk.here, stack: [...walk.stack] });
      for (const part of statement_parts(pipeline.text)) {
        const commands = part.elements.map((element) => command_of(element.text));
        const feed = feeds_removal(commands, walk);
        if (feed) return feed;
        for (const [index, element] of part.elements.entries()) {
          const current = commands[index];
          if (walk_locations(current, walk)) continue;
          const program = walk.cmd ? cmd_program_reason(current) : program_reason(current);
          if (program) return program;
          const moved = wildcards_of(current.args, !walk.cmd && !selects_files(current.args));
          const moving_parent = /^(?:move-item|mi|mv|move|rename-item|rni|ren)$/i.test(current.verb) && move_sources(current.args).some((word) => literal_hits(word, walk, true, moved));
          const method = current.text.search(dotnet_delete) === 0 ? current.args[0]?.pieces[0] : undefined;
          const targets = method?.kind === "group" ? shell_words(method.text, "powershell").slice(0, 1) : current.args;
          const system_target = system_arguments(targets, walk, !method);
          const deleting = delete_verb.test(current.verb) || dotnet_delete.test(current.text);
          if (deleting && system_target) return system_delete_reason;
          const wildcards = deleting && !method ? wildcards_of(current.args, recurses(current.args)) : null;
          if (removes(current) && (moving_parent || app_arguments(current.text, targets, walk, deleting, wildcards))) return app_reason;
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

const powershell_floor_reason = (command: string, scope: FloorScope, cmd = false): string => {
  const nested_statements = split_nested(String(command || ""), true, cmd);
  const statements = nested_statements.map((statement) => statement.text);
  const system_variables = system_path_variables(statements);
  const literal_text = literal_view(String(command || ""), "powershell");
  for (const statement of statements) {
    const reason = statement_reason(statement, system_variables, literal_text(statement));
    if (reason) {
      return reason;
    }
  }
  const nested_pipelines = split_nested(String(command || ""), false, cmd);
  const pipelines = nested_pipelines.map((pipeline) => pipeline.text);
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
  return walk_floor_reason(nested_statements, nested_pipelines, scope);
};

export const command_floor = (command: string, scope: FloorScope, dialect: Dialect = "powershell"): FloorAnalysis => {
  const reason = dialect === "posix"
    ? posix_floor_reason(String(command || ""), scope, powershell_floor_reason)
    : powershell_floor_reason(dialect === "cmd" ? plain_cmd(command) : command, scope, dialect === "cmd");
  return reason ? { reason, uncertain: false } : resolved_floor(command, scope, dialect, powershell_floor_reason);
};

export const floor_reason = (command: string, scope: FloorScope, dialect: Dialect = "powershell"): string => command_floor(command, scope, dialect).reason;
