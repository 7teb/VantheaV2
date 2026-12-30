import { single } from "./command-values.ts";
import { against_location, type Step, type Value } from "./command-walk.ts";

export type StepWrite = { files: string[]; text: string; whole: boolean };

const writers = /^(?:set-content|sc|out-file|new-item|ni)$/;

const path_params = /^(?:path|literalpath|lp|pspath|filepath)$/;

const value_params = /^(?:value|inputobject)$/;

const other_values = /^(?:encoding|filter|include|exclude|credential|stream|width|itemtype|type|name)$/;

const keeps_content = (flag: string): boolean =>
  "append".startsWith(flag) || (flag.length > 2 && ("noclobber".startsWith(flag) || "nooverwrite".startsWith(flag))) || /^(?:wi|wh\w*|stream|filter|include|exclude)$/.test(flag);

export const step_write = (step: Step): StepWrite | null => {
  const name = (single(step.words[0]?.value) ?? "").toLowerCase();
  if (step.dialect !== "powershell" || !step.command || !writers.test(name)) return null;
  let target: Value | null = null;
  let value: Value | null = step.input;
  let positional = 0;
  let whole = true;
  let overwrites = !/^(?:new-item|ni)$/.test(name);
  for (let index = 1; index < step.words.length; index += 1) {
    const word = step.words[index];
    if (!word || word.word.op) return null;
    const flag = /^-(\w+):?$/.exec(word.word.raw)?.[1]?.toLowerCase();
    const next = step.words[index + 1]?.value ?? null;
    if (flag) {
      overwrites ||= "force".startsWith(flag);
      whole &&= !keeps_content(flag);
    }
    if (flag && path_params.test(flag)) target = next;
    else if (flag && value_params.test(flag)) value = next;
    else if (!flag && positional === 0) target = word.value;
    else if (!flag && positional === 1 && name !== "out-file" && name !== "new-item" && name !== "ni") value = word.value;
    if (flag && (path_params.test(flag) || value_params.test(flag) || other_values.test(flag))) index += 1;
    if (!flag) positional += 1;
  }
  const text = single(value);
  if (!target || text === null || ("values" in target && target.values.some((entry) => /[*?[]/.test(entry)))) return null;
  const files = against_location(target, step.location);
  return "values" in files ? { files: files.values, text, whole: whole && overwrites } : null;
};
