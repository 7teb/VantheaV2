import { posix_literal } from "./posix-command.ts";
import { max_words, type PosixTarget } from "./posix-targets.ts";
import { shell_words, type Word } from "./shell-words.ts";
import type { StatementElement, StatementPart } from "./statements.ts";

export type Fact = { name: string; patterns: string[] | null };

type Branch = { outer: Fact[]; failed: Fact[]; left: boolean; open: boolean };

type Outcome = { passed: Fact[]; failed: Fact[] };

type Joiner = StatementPart["joiner"];

type Bracket = { joiner: Joiner; turned: boolean; parts: Outcome[]; joiners: Joiner[] };

export type Facts = Outcome & { held: Fact[]; active: Fact[]; branches: Branch[]; bracket: Bracket | null };

const leaves = /^(?:continue|break|return|exit)$/;

const leaving_group = /^\{[^]*(?:^\{|;|[^&|\\\s]\s*\n)\s*(?:continue|break|return|exit)(?:\s+\d+)?\s*;?\s*\}$/;

const variable_name = (raw: string): string => /^("?)\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))\1$/.exec(raw)?.slice(2).find(Boolean) ?? "";

export const starting_facts = (active: Fact[] = []): Facts => ({ held: active, active, passed: [], failed: [], branches: [], bracket: null });

export const forget_facts = (facts: Facts, name: string): void => {
  const others = (list: Fact[]): Fact[] => list.filter((fact) => fact.name !== name);
  Object.assign(facts, { held: others(facts.held), passed: others(facts.passed), failed: others(facts.failed) });
  for (const branch of facts.branches) Object.assign(branch, { outer: others(branch.outer), failed: others(branch.failed) });
};

const narrowed = (value: PosixTarget, pattern: string): PosixTarget => {
  const plain = pattern.replace(/["']/g, "");
  const every_name = /(?:^|[\\/])\*+$/.test(value.text);
  if (!value.globs || !every_name || /[/$`()\\]/.test(plain) || !(plain.startsWith("*") || /^\*+$/.test(value.text))) return value;
  return { ...value, text: value.text.replace(/\*+$/, () => plain) };
};

export const fitting = (name: string, values: PosixTarget[], facts: Facts): PosixTarget[] =>
  facts.active.reduce((fits, fact) => {
    const { patterns } = fact;
    if (fact.name !== name || !patterns || fits.length * patterns.length > max_words) return fits;
    return fits.flatMap((value) => patterns.map((pattern) => narrowed(value, pattern)));
  }, values);

export const is_plain_file = (text: string, facts: Facts): boolean => {
  const name = variable_name(text);
  return name !== "" && facts.active.some((fact) => fact.name === name && !fact.patterns);
};

export const case_fact = (subject: string, pattern: string): Fact[] => {
  const name = variable_name(subject);
  return name ? [{ name, patterns: pattern.trim().replace(/^\(/, "").split("|").map((entry) => entry.trim()) }] : [];
};

const tested = (words: Word[]): Outcome => {
  const none: Outcome = { passed: [], failed: [] };
  const inner = words.slice(/^(?:\[|\[\[|test)$/.test(words[0]?.raw ?? "") ? 1 : 0, /^\]\]?$/.test(words.at(-1)?.raw ?? "") ? -1 : undefined);
  const negated = inner[0]?.raw === "!";
  const [first, second, third, extra] = negated ? inner.slice(1) : inner;
  if (!first || !second || extra) return none;
  const turned = (fact: Fact, passes: boolean): Outcome => (passes === negated ? { passed: [], failed: [fact] } : { passed: [fact], failed: [] });
  const file = !third && /^-[df]$/.test(first.raw) ? variable_name(second.raw) : "";
  if (file) return turned({ name: file, patterns: null }, first.raw === "-f");
  const pattern = posix_literal(third);
  const compared = pattern !== null && /^(?:==?|!=)$/.test(second.raw) ? variable_name(first.raw) : "";
  return compared && pattern !== null ? turned({ name: compared, patterns: [pattern] }, second.raw !== "!=") : none;
};

const bracket_outcome = ({ parts, joiners }: Bracket): Outcome => ({
  passed: joiners.every((joiner) => joiner === "&&") ? parts.flatMap((part) => part.passed) : [],
  failed: joiners.every((joiner) => joiner === "||") ? parts.flatMap((part) => part.failed) : [],
});

const enter_keyword = (keyword: string, facts: Facts): void => {
  if (keyword === "if" || keyword === "do") {
    facts.branches.push({ outer: facts.held, failed: [], left: false, open: keyword === "if" });
    return;
  }
  const branch = facts.branches.at(-1);
  if (!branch) return;
  if (keyword === "then") {
    branch.failed = facts.failed;
    facts.held = [...facts.held, ...facts.passed];
  } else if (keyword === "else" || keyword === "elif") {
    facts.held = [...branch.outer, ...branch.failed];
    branch.open = false;
    branch.left &&= keyword === "else";
  } else if (keyword === "fi" || keyword === "done") {
    facts.held = [...branch.outer, ...(branch.left ? branch.failed : [])];
    facts.branches.pop();
  }
};

const settle = (facts: Facts, outcome: Outcome, turned: boolean, joiner: Joiner): void => {
  const { passed, failed } = facts;
  const [yes, no] = turned ? [outcome.failed, outcome.passed] : [outcome.passed, outcome.failed];
  facts.passed = joiner === "||" ? [] : joiner === "&&" ? [...passed, ...yes] : yes;
  facts.failed = joiner === "&&" ? [] : joiner === "||" ? [...failed, ...no] : no;
};

const closes = (words: Word[]): boolean => words.some((word) => word.raw === "]]");

const continue_bracket = (facts: Facts, bracket: Bracket, words: Word[], joiner: Joiner): void => {
  facts.active = facts.held;
  bracket.parts.push(tested(words));
  bracket.joiners.push(joiner);
  if (!closes(words)) return;
  facts.bracket = null;
  settle(facts, bracket_outcome(bracket), bracket.turned, bracket.joiner);
};

const strip_keywords = (words: Word[], facts: Facts): { rest: Word[]; turned: boolean } => {
  const first = words.findIndex((word) => !/^(?:if|then|elif|else|fi|do|done|while|until|time|!)$/.test(word.raw));
  const keywords = words.slice(0, first < 0 ? words.length : first).map((word) => word.raw);
  for (const keyword of keywords) enter_keyword(keyword, facts);
  return { rest: words.slice(keywords.length), turned: keywords.filter((keyword) => keyword === "!").length % 2 === 1 };
};

export const follow_tests = (facts: Facts, stages: StatementElement[], joiner: Joiner): void => {
  const parsed = stages.map((stage) => shell_words(stage.text, "posix"));
  if (facts.bracket) {
    continue_bracket(facts, facts.bracket, parsed[0] ?? [], joiner);
    return;
  }
  const { rest, turned } = parsed.map((words) => strip_keywords(words, facts))[0] ?? { rest: [], turned: false };
  const simple = stages.length === 1;
  const { passed, failed } = facts;
  facts.active = [...facts.held, ...(joiner === "&&" ? passed : joiner === "||" ? failed : [])];
  const outcome = simple ? tested(rest) : { passed: [], failed: [] };
  if (rest[0]?.raw === "[[" && !closes(rest)) {
    facts.bracket = { joiner, turned, parts: [outcome], joiners: [] };
    return;
  }
  settle(facts, outcome, turned, joiner);
  if (!leaves.test(rest[0]?.raw ?? "") && !(simple && leaving_group.test(stages[0]?.text ?? ""))) return;
  if (joiner) {
    facts.held = [...facts.held, ...(joiner === "&&" ? failed : passed)];
    return;
  }
  const branch = facts.branches.at(-1);
  if (branch?.open) branch.left = true;
};
