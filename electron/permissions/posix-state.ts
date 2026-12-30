import { hits_app, is_system_path, type FloorScope } from "./floor-shared.ts";
import { is_msys_root_target, msys_resolve, msys_translate, type MsysPath } from "./msys-paths.ts";
import { head_index, posix_literal } from "./posix-command.ts";
import { max_words, plain_target, word_targets, type PosixTarget } from "./posix-targets.ts";
import { fitting, forget_facts, is_plain_file, starting_facts, type Facts } from "./posix-conditions.ts";
import { shell_words, type Word } from "./shell-words.ts";
import type { StatementElement } from "./statements.ts";

export type PosixState = {
  location: string | null;
  previous: string | null;
  stack: (string | null)[];
  variables: Map<string, string>;
  lists: Map<string, PosixTarget[]>;
  facts: Facts;
  hidden: boolean;
  literal: (statement: string) => string;
};

const env_names = new Set(["APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME", "SYSTEMROOT", "WINDIR", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "SYSTEMDRIVE", "TEMP", "TMP"]);

const loop_name = /^[A-Za-z_]\w*$/;

const msys_virtual = /^\/(?:tmp|dev|proc)(?:[\\/]|$)/i;

const assignment = /^([A-Za-z_]\w*)=([\s\S]*)$/;

export const env_value = (name: string): string | null => {
  const key = name.toUpperCase();
  if (key === "HOME") return process.env.USERPROFILE || process.env.HOME || null;
  return env_names.has(key) ? process.env[key] || null : null;
};

const expand_posix = (token: string, variables: Map<string, string>): string => {
  const home = env_value("HOME");
  let value = home ? token.replace(/^~(?=$|[\\/])/, home.replace(/[\\/]+$/, "")) : token;
  const lookup = (name: string): string | undefined => variables.get(name) ?? env_value(name) ?? undefined;
  value = value.replace(/\$\{([a-z_]\w*)\}/gi, (match, name: string) => lookup(name) ?? match);
  value = value.replace(/\$([a-z_]\w*)/gi, (match, name: string) => lookup(name) ?? match);
  return value;
};

export const copy_posix_state = (state: PosixState): PosixState => ({ ...state, stack: [...state.stack], variables: new Map(state.variables), lists: new Map(state.lists), facts: starting_facts(state.facts.active) });

export const choices_of = (target: PosixTarget, state: PosixState): PosixTarget[] => {
  const file = is_plain_file(target.text, state.facts);
  let choices = [target];
  for (const [name, listed] of target.text.includes("$") ? state.lists : []) {
    const use = new RegExp(`\\$(?:\\{${name}\\}|${name}(?!\\w))`, "g");
    if (!choices.some((choice) => choice.text.search(use) >= 0)) continue;
    const values = fitting(name, listed, state.facts);
    if (choices.length > 1 && choices.length * values.length > max_words) {
      choices = [target];
      break;
    }
    choices = choices.flatMap((choice) => values.map((value) => ({ text: choice.text.replace(use, () => value.text), globs: choice.globs || value.globs, expanded: true, file })));
  }
  return choices.map((choice) => ({ ...choice, text: expand_posix(choice.text.trim(), state.variables) }));
};

export const is_msys_system = (rest: string): boolean => is_msys_root_target(rest) || !msys_virtual.test(rest);

export const locate = (value: string, state: PosixState): MsysPath => {
  const translated = msys_translate(value, env_value("HOME"));
  return translated.kind === "relative" && state.location ? msys_resolve(state.location, translated.token) : translated;
};

const protected_place = (place: string, scope: FloorScope): boolean =>
  place.startsWith("/") ? is_msys_system(place) : is_system_path(place) || hits_app(place, scope, true);

const enter = (state: PosixState, location: string | null): void => {
  state.previous = state.location;
  state.location = location;
};

const apply_cd = (verb: string, args: Word[], scope: FloorScope, state: PosixState): void => {
  let index = args.findIndex((word) => !/^-[LPe@]+$/.test(word.raw));
  if (index >= 0 && args[index]?.raw === "--") index += 1;
  const word = index < 0 ? undefined : args[index];
  if (word?.raw === "-" && state.previous) {
    enter(state, state.previous);
    return;
  }
  if (word ? word.op : verb !== "cd") return;
  const targets = word ? word_targets(word) : [plain_target("~")];
  const places = targets
    .flatMap((target) => choices_of(target, state))
    .map((target) => locate(target.text, state))
    .flatMap((target) => (target.kind === "windows" ? [target.path] : target.kind === "msys_root" ? [target.rest] : []));
  const guarded = places.filter((entry) => protected_place(entry, scope));
  const place = guarded.find((entry) => !entry.includes("*")) ?? guarded[0] ?? places[0];
  if (place === undefined) return;
  if (verb === "pushd") state.stack.push(state.location);
  enter(state, place);
};

const store = (name: string, values: PosixTarget[], state: PosixState): void => {
  state.variables.delete(name);
  state.lists.delete(name);
  forget_facts(state.facts, name);
  const only = values.length === 1 ? values[0] : undefined;
  if (only && !only.globs) state.variables.set(name, only.text);
  else if (values.length) state.lists.set(name, values);
};

export const apply_simple = (stage: StatementElement, scope: FloorScope, state: PosixState): boolean => {
  const words = shell_words(stage.text, "posix");
  const { verb, at } = head_index(words);
  for (const word of words.slice(0, at)) {
    const assign = assignment.exec(posix_literal(word) ?? "");
    if (assign) store(assign[1] ?? "", choices_of(plain_target(assign[2] ?? ""), state), state);
  }
  const args = words.slice(at + 1);
  const name = verb === "for" && args[1]?.raw === "in" ? (posix_literal(args[0]) ?? "") : "";
  if (loop_name.test(name)) {
    const values = args.slice(2).filter((word) => !word.op).flatMap(word_targets);
    store(name, values.flatMap((target) => choices_of(target, state)), state);
  }
  if (verb === "popd" && at === 0 && !args.some((word) => /^[-+]/.test(word.raw)) && state.stack.length) enter(state, state.stack.pop() ?? null);
  if (verb !== "cd" && verb !== "pushd") return false;
  apply_cd(verb, args, scope, state);
  return args.length > 0;
};
