import { read_only_command } from "./allowlist.ts";
import { deletes } from "./floor.ts";
import { literal } from "./floor-targets.ts";
import { posix_literal } from "./posix-command.ts";
import { powershell_command } from "./powershell-commands.ts";
import { shell_words } from "./shell-words.ts";
import { split_statements, type Dialect } from "./statements.ts";
import { normalize } from "./text-format.ts";

export type PrefixGrant = { prefix: string; example: string };

const command_word = /^[\w.\\/-]+$/;

const argument_word = /^[\w][\w.:\\/-]*$/;

const process_kill = /^(?:stop-process|spps|kill|taskkill|pkill|killall)(?:\.exe)?(?=\s|$)/i;

const posix_removal = /(?:^|[\s;(&{|])(?:unlink|shred|xargs)(?=\s|$)|(?:^|\s)-(?:delete|exec|execdir|ok|okdir)(?=\s|$)/;

const flag_word = /^(?:--?[a-z?]|\/[a-z?]{1,3}$)/i;

const cmdlet_name = /^[a-z]+-[a-z]+$/i;

const git_push = /^git(?:\.exe)?\s+push(?=\s|$)/i;

const forced_ref = /^[+:](?=.)/;

const statement_matches = (statement: string, prefix: string) => {
  const normalized = normalize(statement);
  return normalized === prefix || normalized.startsWith(`${prefix} `);
};

const unquoted_words = (statement: string, dialect: Dialect): string[] =>
  shell_words(statement, dialect)
    .map((word) => (dialect === "posix" ? posix_literal(word) : (literal(word)?.replace(/`(.)/g, "$1") ?? null)))
    .filter((text): text is string => text !== null);

const flags_of = (statement: string, dialect: Dialect): Set<string> => {
  const text = statement.trim();
  const written = text.split(/\s+/);
  const head = written[0] ?? "";
  const cmdlet = dialect === "powershell" && (cmdlet_name.test(head) || powershell_command(head) !== null);
  const words = [...written, ...unquoted_words(text, dialect)];
  const flags = words
    .filter((word) => flag_word.test(word))
    .map((word) => word.split(/[=:]/)[0] ?? word)
    .filter((name) => !/\s/.test(name))
    .map((name) => (cmdlet || name.startsWith("/") ? name.toLowerCase() : name));
  const refs = git_push.test(text) ? words.flatMap((word) => forced_ref.exec(word)?.[0] ?? []) : [];
  return new Set([...flags, ...refs]);
};

const never_granted = (dialect: Dialect) => (statement: string) =>
  deletes(statement) || process_kill.test(statement.trim()) || (dialect === "posix" && posix_removal.test(statement));

const acting_statements = (command: string, dialect: Dialect): string[] => {
  const statements = split_statements(command, dialect);
  const acting = statements.filter((statement) => !read_only_command(statement, dialect));
  return acting.length ? acting : statements;
};

export const suggest_prefix = (command: string, dialect: Dialect = "powershell"): string | null => {
  const statements = acting_statements(command, dialect);
  const first = statements[0];
  if (!first || statements.some(never_granted(dialect))) {
    return null;
  }
  const words = first.trim().split(/\s+/);
  const head = words[0] ?? "";
  if (!command_word.test(head)) {
    return null;
  }
  const second = words[1];
  if (second !== undefined && !argument_word.test(second)) {
    return null;
  }
  const prefix = second === undefined ? head : `${head} ${second}`;
  return statements.every((statement) => statement_matches(statement, normalize(prefix))) ? prefix : null;
};

const covered_by = (statement: string, grant: PrefixGrant, dialect: Dialect): boolean => {
  const prefix = normalize(grant.prefix);
  if (!prefix || !statement_matches(statement, prefix)) {
    return false;
  }
  const example = acting_statements(grant.example, dialect).find((entry) => statement_matches(entry, prefix)) ?? "";
  const allowed = flags_of(example, dialect);
  return [...flags_of(statement, dialect)].every((flag) => allowed.has(flag));
};

export const covering_prefixes = (command: string, grants: PrefixGrant[], dialect: Dialect = "powershell"): string[] => {
  const statements = acting_statements(command, dialect);
  if (!statements.length || !grants.length) {
    return [];
  }
  const blocked = never_granted(dialect);
  const used: string[] = [];
  for (const statement of statements) {
    const grant = blocked(statement) ? undefined : grants.find((entry) => covered_by(statement, entry, dialect));
    if (!grant) {
      return [];
    }
    if (!used.includes(grant.prefix)) {
      used.push(grant.prefix);
    }
  }
  return used;
};
