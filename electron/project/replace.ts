import { ToolFailureError } from "../tools/types.ts";

export type Replacement = { updated: string; replaced: number; flexible: boolean };

type Match = { start: number; end: number };

const escape_regex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const blank = "[^\\S\\r\\n]";
const line_break = "\\r?\\n";

const line_pattern = (value: string) => new RegExp(value.split(/\r?\n/).map(escape_regex).join(line_break), "g");

const leading_pattern = (value: string) => {
  const [first, ...rest] = value.split(/\r?\n/);
  if (rest.length) {
    return `${first ? `${blank}*` : ""}${`${line_break}${blank}*`.repeat(rest.length)}`;
  }
  return first ? `(?:${blank}+|^)` : "";
};

const trailing_pattern = (value: string) => {
  const lines = value.split(/\r?\n/);
  if (lines.length > 1) {
    return `${`${blank}*${line_break}`.repeat(lines.length - 1)}${lines.at(-1) ? `${blank}*` : ""}`;
  }
  return value ? `(?:${blank}+|$)` : "";
};

const flexible_pattern = (value: string) => {
  const core = value.trim();
  const start = value.indexOf(core);
  const body = core.split(/\s+/).map(escape_regex).join("\\s+");
  return new RegExp(`${leading_pattern(value.slice(0, start))}${body}${trailing_pattern(value.slice(start + core.length))}`, "gm");
};

const ending_near = (original: string, start: number, end: number) => {
  const next = original.indexOf("\n", end);
  const found = next >= 0 ? next : original.lastIndexOf("\n", start);
  return found > 0 && original[found - 1] === "\r" ? "\r\n" : "\n";
};

const with_file_endings = (original: string, matched: string, start: number, replacement: string) => {
  const parts = replacement.split(/\r?\n/);
  const breaks = parts.length - 1;
  const endings = matched.match(/\r?\n/g) ?? [ending_near(original, start, start + matched.length)];
  const last = endings.length - 1;
  return parts.map((part, index) => (index === breaks ? part : `${part}${endings[index === breaks - 1 ? last : Math.min(index, last)]}`)).join("");
};

const replace_matches = (original: string, matches: Match[], old_string: string, new_string: string): Replacement => {
  const verbatim = new_string.includes("\r") && !old_string.includes("\r");
  const parts: string[] = [];
  let flexible = false;
  let from = 0;
  for (const { start, end } of matches) {
    const matched = original.slice(start, end);
    flexible ||= matched !== old_string;
    parts.push(original.slice(from, start), verbatim ? new_string : with_file_endings(original, matched, start, new_string));
    from = end;
  }
  parts.push(original.slice(from));
  return { updated: parts.join(""), replaced: matches.length, flexible };
};

const pattern_matches = (original: string, pattern: RegExp): Match[] => Array.from(original.matchAll(pattern), (match) => ({ start: match.index, end: match.index + match[0].length }));

const exact_matches = (original: string, old_string: string): Match[] => {
  const wanted = old_string.replaceAll("\r\n", "\n");
  if (wanted.includes("\r")) {
    return pattern_matches(original, line_pattern(old_string));
  }
  const text = original.replaceAll("\r\n", "\n");
  const matches: Match[] = [];
  let dropped = 0;
  let pair = original.indexOf("\r\n");
  const original_index = (index: number): number => {
    while (pair >= 0 && pair - dropped < index) {
      dropped += 1;
      pair = original.indexOf("\r\n", pair + 2);
    }
    return index + dropped;
  };
  for (let found = text.indexOf(wanted); found >= 0; found = text.indexOf(wanted, found + wanted.length)) {
    const start = original_index(found);
    matches.push({ start, end: original_index(found + wanted.length) });
  }
  return matches;
};

const not_found =
  "old_string was not found in the file, even allowing for differences in whitespace, indentation and line endings. Read the exact region again with read_file (start_line and limit) and copy the text verbatim, or pick a shorter unique anchor. The file was not changed.";

const too_long =
  "old_string was not found in the file as an exact match, and it is too long to try a match that ignores differences in whitespace. Read the exact region again with read_file (start_line and limit) and copy the text verbatim, or pick a shorter unique anchor. The file was not changed.";

const flexible_matches = (original: string, old_string: string, path: string): Match[] => {
  try {
    return pattern_matches(original, flexible_pattern(old_string));
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    throw new ToolFailureError(too_long, { kind: "replace_not_found", path });
  }
};

export const apply_replacement = (original: string, old_string: string, new_string: string, expected: number, path: string): Replacement => {
  if (old_string.includes("\r")) {
    const parts = original.split(old_string);
    if (parts.length - 1 === expected) {
      return { updated: parts.join(new_string), replaced: expected, flexible: false };
    }
  }
  const exact = exact_matches(original, old_string);
  if (exact.length === expected) {
    return replace_matches(original, exact, old_string, new_string);
  }
  if (exact.length > 0) {
    throw new Error(
      `old_string occurs ${exact.length} times but expected_replacements is ${expected}; include more surrounding lines so it is unique, or pass expected_replacements ${exact.length} to replace every occurrence. The file was not changed.`,
    );
  }
  if (!old_string.trim()) {
    throw new ToolFailureError("old_string was not found, and it contains only whitespace, so no whitespace-flexible match was tried. The file was not changed.", { kind: "replace_not_found", path });
  }
  const matches = flexible_matches(original, old_string, path);
  if (matches.length === 0) {
    throw new ToolFailureError(not_found, { kind: "replace_not_found", path });
  }
  if (matches.length !== expected) {
    throw new Error(
      `old_string is not an exact match, and its whitespace-flexible form occurs ${matches.length} times but expected_replacements is ${expected}; make old_string longer and more specific. The file was not changed.`,
    );
  }
  return replace_matches(original, matches, old_string, new_string);
};
