import path from "node:path";
import { error_text } from "../storage/coerce.ts";
import { glob_pattern } from "./script-loads.ts";

export type FloorScope = { app_roots: readonly string[]; project_root: string; cwd: string; guard_writes?: boolean };

export type Wildcards = { folders: boolean; posix: boolean; hidden?: boolean };

export const delete_names = "remove-item|ri|rm|rmdir|rd|del|erase";

export const dotnet_delete = /\[(?:system\.)?io\.(?:directory|file)\]::delete\s*\(/i;

export const app_reason = "deleting or moving VantheaX's own chats, media or settings";

export const app_write_reason = "writing into VantheaX's own chats, media or settings";

export const system_delete_reason = "deleting Windows / System32 / Program Files / a drive root / boot files";

export const system_variable_reason = "deleting a system path held in a variable";

export const hklm_reason = "deleting HKEY_LOCAL_MACHINE registry keys";

export const partition_reason = "diskpart / bcdedit can wipe partitions or break the boot configuration";

export const format_reason = "formatting a drive";

export const shadow_reason = "deleting volume shadow copies";

export const cipher_reason = "wiping free disk space with cipher /w";

const system_path =
  /(%systemroot%|%windir%|\$\{?env:(?:systemroot|windir|programfiles(?:\(x86\))?|programw6432)\}?|\$\{?env:systemdrive\}?[\\/]?(?=["'*\s)]|$)|[a-z]:\\windows\b|\\system32\b|[a-z]:\\program files|[\\/]boot[\\/]|[a-z]:[\\/](?=["'*\s)]|$))/i;

export const is_system_path = (text: string): boolean => system_path.test(text.replace(/\//g, "\\"));

const partition_program = /(?:^|[\\/])(?:diskpart|bcdedit)(?:\.exe)?$/i;

const format_program = /[\\/](?:format\.com|system32[\\/]format)$/i;

const drive_argument = /(?:^|[\s"',])[a-z]:[\\/]?(?=[\s"',]|$)/i;

export const started_program_reason = (program: string, text: string): string => {
  if (partition_program.test(program)) return partition_reason;
  return format_program.test(program) && drive_argument.test(text) ? format_reason : "";
};

const wildcard = /[*?[]/;

const every_name = /^\*+$/;

const names_match = (segment: string, names: string[], posix: boolean, hidden = true): boolean => {
  if (!wildcard.test(segment)) return names.some((name) => name.toLowerCase() === segment.toLowerCase());
  try {
    const { source } = glob_pattern((posix ? segment.replaceAll("[^", "[!") : segment).replace(/\*{2,}/g, "*"));
    const pattern = new RegExp(source, posix ? "" : "i");
    return names.some((name) => pattern.test(name) && (hidden || segment.startsWith(".") || !name.startsWith(".")));
  } catch (error) {
    console.warn(`[permissions] the wildcard ${segment} is not valid and matches nothing: ${error_text(error)}`);
    return false;
  }
};

export const is_system_glob = (text: string, posix = false): boolean => {
  const normalized = text.replace(/\//g, "\\").replace(/^\\\\[?.]\\/, "");
  const first = /^[a-z]:\\([^\\]+)/i.exec(normalized)?.[1] ?? "";
  return wildcard.test(first) && names_match(first, ["Windows", "Program Files", "Program Files (x86)", "Boot"], posix);
};

const every_folder = /^([a-z]:)\\(?:\*+\\)+(?=[^\\]*[^*?.\\])/i;

export const below_every_folder = (text: string): boolean => {
  const named = text.replace(every_folder, "$1\\-\\");
  if (named === text || is_system_path(named)) return false;
  const first = named.split("\\")[2] ?? "";
  return !wildcard.test(first) || !names_match(first, ["System32"], true);
};

export const mentions_app_data = (text: string): boolean => /appdata[\\/]roaming[\\/]vantheax/i.test(text);

export const path_key = (value: string) => path.win32.resolve(value).toLowerCase().replace(/\\+$/, "");

export const within = (root: string, target: string) => {
  const base = path_key(root);
  const key = path_key(target);
  return key === base || key.startsWith(`${base}\\`);
};

export const strictly_within = (root: string, target: string) => path_key(target).startsWith(`${path_key(root)}\\`);

export const in_project = (target: string | null, scope: FloorScope) =>
  target !== null && Boolean(scope.project_root) && strictly_within(scope.project_root, target);

const segments_of = (value: string): string[] => path.win32.resolve(value).replace(/\\+$/, "").split("\\");

const wildcard_reaches = (root: string, target: string, wildcards: Wildcards): boolean => {
  const names = segments_of(root);
  const pattern = segments_of(target);
  const deeper = pattern.slice(names.length);
  if (!deeper.length && !wildcards.folders) return false;
  if (deeper.length && every_name.test(pattern[names.length - 1] ?? "") && !deeper.every((segment) => every_name.test(segment))) return false;
  return pattern.slice(0, names.length).every((segment, index) => names_match(segment, [names[index] ?? ""], wildcards.posix, wildcards.hidden ?? !wildcards.posix));
};

type Containment = (root: string, target: string) => boolean;

const in_nested_project = (root: string, target: string, scope: FloorScope, inside: Containment): boolean =>
  Boolean(scope.project_root) && strictly_within(root, scope.project_root) && inside(scope.project_root, target);

const hits_root = (root: string, target: string, scope: FloorScope, ancestors: boolean, inside: Containment): boolean =>
  (within(root, target) || (ancestors && within(target, root))) && !in_nested_project(root, target, scope, inside);

export const hits_app = (target: string | null, scope: FloorScope, ancestors = false): boolean =>
  target !== null && scope.app_roots.some((root) => hits_root(root, target, scope, ancestors, strictly_within));

export const wildcard_hits_app = (target: string | null, scope: FloorScope, wildcards: Wildcards): boolean =>
  target !== null &&
  wildcard.test(target) &&
  scope.app_roots.some((root) => wildcard_reaches(root, target, wildcards) && !in_nested_project(root, target, scope, strictly_within));

export const writes_app = (target: string | null, scope: FloorScope, ancestors = false): boolean =>
  target !== null && scope.app_roots.some((root) => hits_root(root, target, scope, ancestors, within));
