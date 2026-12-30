import path from "node:path";
import {
  app_reason,
  app_write_reason,
  below_every_folder,
  cipher_reason,
  format_reason,
  hits_app,
  hklm_reason,
  is_system_glob,
  is_system_path,
  mentions_app_data,
  partition_reason,
  shadow_reason,
  started_program_reason,
  system_delete_reason,
  wildcard_hits_app,
  writes_app,
  type FloorScope,
  type Wildcards,
} from "./floor-shared.ts";
import { plain_cmd } from "./cmd-text.ts";
import { literal_view } from "./floor-quotes.ts";
import { posix_destinations, type PosixDestination } from "./floor-writes-posix.ts";
import { msys_translate } from "./msys-paths.ts";
import { basename, head_index, is_flag, posix_literal } from "./posix-command.ts";
import { apply_simple, choices_of, copy_posix_state, env_value, is_msys_system, locate, type PosixState } from "./posix-state.ts";
import { plain_target, word_targets, type PosixTarget } from "./posix-targets.ts";
import { case_fact, follow_tests, starting_facts } from "./posix-conditions.ts";
import { shell_words, type Word } from "./shell-words.ts";
import { powershell_entry } from "./powershell-arguments.ts";
import { posix_script, type PosixPipeline } from "./statements-posix.ts";
import type { StatementElement } from "./statements.ts";

export type CrossFloor = (command: string, scope: FloorScope, cmd?: boolean) => string;

export const dd_reason = "overwriting a raw disk device with dd";

const delete_verbs = new Set(["rm", "rmdir", "unlink", "shred"]);

const removal_verbs = new Set(["rm", "rmdir", "unlink", "shred", "mv"]);

const xargs_arg_flags = new Set(["-I", "-d", "-n", "-P", "-L", "-s", "-E", "-a"]);

const find_lead_flags = new Set(["-H", "-L", "-P"]);

const launchers = new Set(["winpty", "start"]);

const root_pattern = /^[a-z]:\\(?=[^\\]*[*?[])(?!\*+$)[^\\]+$/i;

const every_place = /^[a-z]:\\(?:\*+(?:\\|$))+$/i;

const disk_device = /\/dev\/(?:sd|nvme|disk|hd|vd|mmcblk)|\/\/\.\/physicaldrive|\\\\\.\\physicaldrive/i;

const dd_disk = /\bof=["']?(?:\/dev\/(?:sd|nvme|disk|hd|vd|mmcblk)|\/\/\.\/physicaldrive|\\\\\.\\physicaldrive)/i;

type Classification = "system" | "app" | "none" | "unresolved";

const program_reason = (statement: string, bare: string): string => {
  const words = shell_words(statement, "posix");
  const { verb, at } = head_index(words);
  const program = launchers.has(verb) ? words.slice(at + 1).find((word) => posix_literal(word) !== "") : words[at];
  const started = started_program_reason(posix_literal(program) ?? "", statement);
  if (started) return started;
  if (/(?:^|[\s;&|(/])(?:diskpart|bcdedit)(?:\.exe)?(?=\s|$)/i.test(bare)) return partition_reason;
  if (/(?:^|[\s;&|(/])(?:parted|sfdisk|fdisk|gdisk)(?:\.exe)?(?=\s|$)/i.test(bare) && disk_device.test(statement)) return partition_reason;
  if (/(?:^|\s)format(?:\.com)?\s+(?:\/\/?\S+\s+)*[a-z]:/i.test(bare)) return format_reason;
  if (/(?:^|[\s;&|(/])(?:mkfs(?:\.\w+)?|mke2fs|mkntfs)(?=\s|$)/i.test(bare) && disk_device.test(statement)) return format_reason;
  if (/\bvssadmin(?:\.exe)?\s+delete\s+shadows\b/i.test(bare) || /\bwmic(?:\.exe)?\s+shadowcopy\s+delete\b/i.test(bare)) return shadow_reason;
  if (/\bcipher(?:\.exe)?\s+\/\/?w\b/i.test(bare)) return cipher_reason;
  if (/(?:^|[\s;&|(/])dd(?=\s)/i.test(bare) && dd_disk.test(statement)) return dd_reason;
  if (/(?:^|[\s;&|(/])reg(?:\.exe)?\s+delete\b/i.test(bare) && /\b(?:hklm|hkey_local_machine)\b/i.test(statement)) return hklm_reason;
  return "";
};

const unresolved_class = (expanded: string): Classification => {
  const translated = msys_translate(expanded, env_value("HOME"));
  if (translated.kind === "msys_root") {
    const cut = translated.rest.search(/[$`]/);
    if (cut < 0) return is_msys_system(translated.rest) ? "system" : "unresolved";
    const head = translated.rest.slice(0, cut);
    const dir = head.slice(0, head.lastIndexOf("/"));
    return dir && is_msys_system(dir) ? "system" : "unresolved";
  }
  const text = translated.kind === "windows" ? translated.path : translated.token.replace(/\//g, "\\");
  if (is_system_path(text)) return "system";
  return mentions_app_data(text) ? "app" : "unresolved";
};

type Classify = (target: PosixTarget) => Classification;

const on_system_drive = (path: string): boolean => path.slice(0, 2).toUpperCase() === (env_value("SYSTEMDRIVE") ?? "C:").toUpperCase();

const names_system = (path: string, globs: boolean, expanded: boolean, found: string[]): boolean => {
  if (expanded && found.length && every_place.test(path)) {
    return found.some((name) => (/[*?[]/.test(name) && on_system_drive(path)) || names_system(path.replace(/\\*$/, () => `\\${name}`), true, true, []));
  }
  if (expanded && below_every_folder(path)) return false;
  return (globs && is_system_glob(path, true)) || (is_system_path(path) && !(expanded && root_pattern.test(path)));
};

const classifier = (scope: FloorScope, state: PosixState, ancestors = false, wildcards: Wildcards | null = null, found: string[] = []): Classify => {
  const swept = state.location?.includes("*") ? state.location : null;
  const classify = ({ text, globs, expanded, file }: PosixTarget): Classification => {
    if (/[$`]/.test(text)) return unresolved_class(text);
    const target = locate(text, state);
    if (target.kind === "relative") return "none";
    if (target.kind === "msys_root") return is_msys_system(target.rest) ? "system" : "none";
    if (names_system(target.path, globs, expanded || (swept !== null && target.path.startsWith(swept)), found)) return "system";
    const reach = wildcards && { ...wildcards, folders: wildcards.folders && !file, hidden: state.hidden || wildcards.hidden };
    return hits_app(target.path, scope, ancestors) || (globs && reach && wildcard_hits_app(target.path, scope, reach)) ? "app" : "none";
  };
  return (target) => {
    const found = new Set(choices_of(target, state).map(classify));
    return (["system", "app", "unresolved"] as const).find((entry) => found.has(entry)) ?? "none";
  };
};

const write_hit = (scope: FloorScope, state: PosixState) => (target: PosixDestination): boolean =>
  choices_of(plain_target(target.token), state).some(({ text }) => {
    if (/[$`]/.test(text)) return unresolved_class(text) === "app";
    const located = locate(text, state);
    return located.kind === "windows" && writes_app(located.path, scope, target.ancestors);
  });

const targets_of = (words: Word[], at: number): PosixTarget[] =>
  words.slice(at + 1).filter((word) => !is_flag(word)).flatMap(word_targets);

const move_sources = (words: Word[], at: number): PosixTarget[] => {
  const sources: PosixTarget[] = [];
  let destination = false;
  let literal = false;
  for (let index = at + 1; index < words.length; index += 1) {
    const word = words[index] as Word;
    if (!literal && word.raw === "--") {
      literal = true;
      continue;
    }
    if (!literal && is_flag(word)) {
      const flag = word.raw.split("=")[0];
      if (flag === "-t" || flag === "--target-directory") {
        destination = true;
      }
      if (!word.raw.includes("=") && (flag === "-t" || flag === "--target-directory" || flag === "-S" || flag === "--suffix")) {
        index += 1;
      }
      continue;
    }
    if (posix_literal(word) === null) return [];
    sources.push(...word_targets(word));
  }
  return destination || sources.length < 2 ? sources : sources.slice(0, -1);
};

const find_roots = (rest: Word[]): Word[] => {
  let index = 0;
  while (index < rest.length) {
    const raw = (rest[index] as Word).raw;
    if (find_lead_flags.has(raw) || /^-O/.test(raw)) index += 1;
    else if (raw === "-D") index += 2;
    else break;
  }
  const after = rest.slice(index);
  const flag = after.findIndex(is_flag);
  return after.slice(0, flag >= 0 ? flag : after.length);
};

const find_names = (rest: Word[]): string[] => {
  const action = rest.findIndex((word) => word.raw === "-delete" || /^-(?:exec|ok)/.test(word.raw));
  const names: string[][] = [[]];
  for (const [index, word] of rest.slice(0, action < 0 ? rest.length : action).entries()) {
    const before = rest[index - 1]?.raw ?? "";
    if (/^\\?["']?\(/.test(word.raw) && /^(?:!|-not)$/.test(before)) return [];
    if (/^-or?$/.test(word.raw)) names.push([]);
    const name = /^-i?name$/.test(word.raw) && !/^(?:!|-not)$/.test(before) ? posix_literal(rest[index + 1]) : null;
    if (name) names.at(-1)?.push(name);
  }
  return names.every((entry) => entry.length) ? names.flat() : [];
};

const finds_files = (rest: Word[]): boolean =>
  !rest.some((word) => /^-or?$/.test(word.raw)) && rest.some((word, index) => word.raw === "-type" && rest[index + 1]?.raw === "f" && !/^(?:!|-not)$/.test(rest[index - 1]?.raw ?? ""));

const find_reason = (words: Word[], at: number, scope: FloorScope, state: PosixState): string => {
  const rest = words.slice(at + 1);
  const deletes = rest.some((word, index) => word.raw === "-delete" || ((word.raw === "-exec" || word.raw === "-execdir") && removal_verbs.has(basename(posix_literal(rest[index + 1]) ?? ""))));
  if (!deletes) return "";
  const depth = rest.find((_, index) => rest[index - 1]?.raw === "-maxdepth")?.raw ?? "";
  const runs = rest.some((word) => /^-exec/.test(word.raw));
  const shallow = /^[01]$/.test(depth) && (!runs || finds_files(rest));
  const given = find_roots(rest);
  const roots = given.length ? given.flatMap(word_targets) : [{ ...plain_target("*"), globs: true }];
  const inside = given.length && runs && depth === "1" ? roots.map((root) => ({ ...root, text: `${root.text}/*` })) : [];
  const found = [...roots, ...inside].map(classifier(scope, state, true, { folders: !shallow, posix: true, hidden: !given.length }, find_names(rest)));
  return found.includes("system") ? system_delete_reason : found.includes("app") ? app_reason : "";
};

const removes = (verb: string, args: Word[]): boolean => {
  if (verb !== "xargs") return delete_verbs.has(verb);
  let index = 0;
  while (index < args.length) {
    const word = args[index] as Word;
    if (is_flag(word)) {
      index += xargs_arg_flags.has(word.raw) ? 2 : 1;
      continue;
    }
    return removal_verbs.has(basename(posix_literal(word) ?? ""));
  }
  return false;
};

const feeds_removal = (elements: StatementElement[], scope: FloorScope, state: PosixState): string => {
  let carries: Classification = "none";
  for (const element of elements) {
    const words = shell_words(element.text, "posix");
    const { verb, at } = head_index(words);
    if (removes(verb, words.slice(at + 1))) {
      if (carries === "system") return system_delete_reason;
      if (carries === "app") return app_reason;
      continue;
    }
    const classify = classifier(scope, state, false, null, verb === "find" ? find_names(words.slice(at + 1)) : []);
    for (const token of targets_of(words, at)) {
      const hit = classify(token);
      if (hit === "system" || hit === "app") carries = hit;
    }
  }
  return "";
};

const launch_cross = (statement: string): { text: string; cmd: boolean }[] => {
  const words = shell_words(statement, "posix");
  const { verb, at } = head_index(words);
  const rest = words.slice(at + 1);
  if (verb === "powershell" || verb === "pwsh") {
    const args = rest.map((word) => posix_literal(word) ?? word.raw);
    const entry = powershell_entry(verb, args);
    if (!entry || entry.kind === "file") return [];
    const text = entry.kind === "encoded" ? Buffer.from(args[entry.at] ?? "", "base64").toString("utf16le") : args.slice(entry.at).join(" ");
    return text ? [{ text, cmd: false }] : [];
  }
  if (verb === "cmd") {
    const flag = rest.findIndex((word) => /^\/\/?[ck]$/i.test(word.raw));
    const value = rest.slice(flag + 1).map(posix_literal).filter((entry): entry is string => entry !== null).join(" ");
    return flag >= 0 && value ? [{ text: plain_cmd(value).replace(/(?<!&)&(?!&)/g, ";"), cmd: true }] : [];
  }
  return [];
};

const classify_stage = (stage: StatementElement, scope: FloorScope, state: PosixState): string => {
  const words = shell_words(stage.text, "posix");
  const { verb, at } = head_index(words);
  if (verb === "find") return find_reason(words, at, scope, state);
  if (verb === "mv") {
    const moved = move_sources(words, at).map(classifier(scope, state, true, { folders: true, posix: true }));
    return moved.includes("app") || targets_of(words, at).map(classifier(scope, state)).includes("app") ? app_reason : "";
  }
  if (!delete_verbs.has(verb)) return "";
  const folders = verb === "rm" && words.slice(at + 1).some((word) => /^(?:-[a-z]*r|--rec)/i.test(word.raw));
  const found = targets_of(words, at).map(classifier(scope, state, true, { folders, posix: true }));
  return found.includes("system") ? system_delete_reason : found.includes("app") ? app_reason : "";
};

const walk_pipeline = (pipeline: PosixPipeline, scope: FloorScope, cross: CrossFloor | undefined, state: PosixState): string => {
  follow_tests(state.facts, pipeline.stages, pipeline.joiner);
  const here = state.location && !/^\/|\*/.test(state.location) ? { ...scope, cwd: state.location } : scope;
  for (const stage of pipeline.stages) {
    const program = program_reason(stage.text, state.literal(stage.text));
    if (program) return program;
    if (cross) {
      for (const payload of launch_cross(stage.text)) {
        const hit = cross(payload.text, here, payload.cmd);
        if (hit) return hit;
      }
    }
  }
  const cd = pipeline.simple ? apply_simple(pipeline.stages[0] as StatementElement, scope, state) : false;
  if (!cd) {
    const writes = write_hit(scope, state);
    for (const stage of pipeline.stages) {
      const reason = classify_stage(stage, scope, state);
      if (reason) return reason;
      if (scope.guard_writes && posix_destinations(shell_words(stage.text, "posix")).some(writes)) return app_write_reason;
    }
    const feed = feeds_removal(pipeline.stages, scope, state);
    if (feed) return feed;
  }
  for (const nested of pipeline.nested) {
    const hit = run(nested, scope, cross, copy_posix_state(state));
    if (hit) return hit;
  }
  for (const { subject, pattern, text } of pipeline.branches) {
    const chosen = copy_posix_state(state);
    chosen.facts = starting_facts([...state.facts.active, ...case_fact(subject, pattern)]);
    const hit = run(text, scope, cross, chosen);
    if (hit) return hit;
  }
  return "";
};

const run = (command: string, scope: FloorScope, cross: CrossFloor | undefined, state: PosixState): string => {
  const { pipelines, payloads } = posix_script(command);
  for (const payload of payloads) {
    const hit = run(payload, scope, cross, copy_posix_state(state));
    if (hit) return hit;
  }
  for (const pipeline of pipelines) {
    const hit = walk_pipeline(pipeline, scope, cross, state);
    if (hit) return hit;
  }
  return "";
};

export const posix_floor_reason = (command: string, scope: FloorScope, cross?: CrossFloor): string =>
  run(String(command || ""), scope, cross, {
    location: scope.cwd ? path.win32.resolve(scope.cwd) : null,
    previous: null,
    stack: [],
    variables: new Map(),
    lists: new Map(),
    facts: starting_facts(),
    hidden: /\bdotglob\b/.test(command),
    literal: literal_view(String(command || ""), "posix"),
  });
