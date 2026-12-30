import { blank_quotes } from "./floor-quotes.ts";
import { posix_literal } from "./posix-command.ts";
import { backtick_end, dollar_single_end, double_end, paren_end, parameter_end, single_end } from "./posix-lex.ts";
import { shell_words, type Word } from "./shell-words.ts";

export type PosixTarget = { text: string; globs: boolean; expanded: boolean; file: boolean };

export const max_words = 5000;

export const plain_target = (text: string): PosixTarget => ({ text, globs: false, expanded: false, file: false });

const literal_end = (raw: string, index: number): number => {
  const char = raw[index];
  const next = raw[index + 1];
  if (char === "\\") return index + 2;
  if (char === "'") return single_end(raw, index);
  if (char === '"') return double_end(raw, index);
  if (char === "`") return backtick_end(raw, index);
  if (char !== "$") return index;
  if (next === "'") return dollar_single_end(raw, index);
  if (next === "{") return parameter_end(raw, index);
  return next === "(" ? paren_end(raw, index + 1) : index;
};

const brace_cuts = (raw: string): number[] | null => {
  const open: number[][] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const end = literal_end(raw, index);
    if (end > index) {
      index = end - 1;
      continue;
    }
    if (raw[index] === "{") open.push([index]);
    else if (raw[index] === ",") open.at(-1)?.push(index);
    else if (raw[index] === "}") {
      const cuts = open.pop();
      if (cuts && cuts.length > 1) return [...cuts, index];
    }
  }
  return null;
};

const brace_words = (raw: string): string[] => {
  const words: string[] = [];
  const pending = [raw];
  while (pending.length) {
    const word = pending.pop() as string;
    const cuts = brace_cuts(word);
    if (!cuts) {
      words.push(word);
      continue;
    }
    if (words.length + pending.length + cuts.length > max_words) return [raw];
    const before = word.slice(0, cuts[0]);
    const after = word.slice((cuts.at(-1) as number) + 1);
    for (let index = 1; index < cuts.length; index += 1) pending.push(before + word.slice((cuts[index - 1] as number) + 1, cuts[index]) + after);
  }
  return words;
};

export const word_targets = (word: Word): PosixTarget[] => {
  const words = word.raw.includes("{") ? brace_words(word.raw) : [word.raw];
  return words.flatMap((raw) => {
    const text = posix_literal(raw === word.raw ? word : shell_words(raw, "posix")[0]);
    return text === null ? [] : [{ text, globs: /[*?[$]/.test(blank_quotes(raw, "posix").replace(/\\[^]/g, "")), expanded: words.length > 1, file: false }];
  });
};
