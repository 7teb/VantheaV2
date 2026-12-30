import { quote_of, skip_group, skip_quoted, comment_end } from "./powershell-lex.ts";
import { plain_cmd } from "./cmd-text.ts";
import { shell_words, type Word } from "./shell-words.ts";
import { powershell_entry } from "./powershell-arguments.ts";
import { split_pipelines_posix, split_statements_posix, statement_parts_posix } from "./statements-posix.ts";

export type Dialect = "powershell" | "cmd" | "posix" | "unknown";

export type StatementElement = { text: string; start: number };

export type StatementPart = { text: string; start: number; line: number; joiner: "" | "&&" | "||"; elements: StatementElement[] };

export { quote_of, skip_group } from "./powershell-lex.ts";

const inner_groups = (text: string): string[] => {
  const groups: string[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (quote_of(char) === "'") {
      index = skip_quoted(text, index);
      continue;
    }
    if (quote_of(char) === '"') {
      const end = skip_quoted(text, index);
      groups.push(...inner_groups_in_string(text.slice(index + 1, end - 1)));
      index = end;
      continue;
    }
    if (char === "`") {
      index += 2;
      continue;
    }
    if (char === "(" || char === "{") {
      const end = skip_group(text, index);
      groups.push(text.slice(index + 1, Math.max(index + 1, end - 1)));
      index = end;
      continue;
    }
    index += 1;
  }
  return groups;
};

const inner_groups_in_string = (text: string): string[] => {
  const groups: string[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === "`") {
      index += 2;
      continue;
    }
    if (text[index] === "$" && text[index + 1] === "(") {
      const end = skip_group(text, index + 1);
      groups.push(text.slice(index + 2, Math.max(index + 2, end - 1)));
      index = end;
      continue;
    }
    index += 1;
  }
  return groups;
};

type Segment = { text: string; start: number; end: number; after: string };

const scan_segments = (source: string): Segment[] => {
  const segments: Segment[] = [];
  let current = "";
  let last = "";
  let begin = 0;
  let index = 0;
  const append = (text: string) => {
    current += text;
    last = text.at(-1) ?? last;
  };
  const cut = (after: string, next: number) => {
    segments.push({ text: current, start: begin, end: index, after });
    current = "";
    last = "";
    index = next;
    begin = next;
  };
  let string_end = false;
  while (index < source.length) {
    const char = source[index] ?? "";
    const token_start: boolean = string_end || last === "" || /[\s;|&(){}]/.test(last);
    string_end = false;
    if (quote_of(char)) {
      const end = skip_quoted(source, index);
      append(source.slice(index, end));
      index = end;
      string_end = token_start;
      continue;
    }
    if (char === "`") {
      const next = source[index + 1] ?? "";
      append(next === "\n" || next === "\r" ? " " : char + next);
      index += next === "\r" && source[index + 2] === "\n" ? 3 : 2;
      continue;
    }
    if (char === "(" || char === "{") {
      const end = skip_group(source, index);
      append(source.slice(index, end));
      index = end;
      continue;
    }
    if (token_start && (char === "#" || (char === "<" && source[index + 1] === "#"))) {
      if (char === "<") append(" ");
      index = comment_end(source, index);
      continue;
    }
    if (token_start && source.startsWith("--%", index) && /^(?:\s|$)/.test(source.slice(index + 3, index + 4))) {
      const stop = source.slice(index).search(/[\r\n|]/);
      const end = stop < 0 ? source.length : index + stop;
      append(source.slice(index, end));
      index = end;
      continue;
    }
    if (char === "|") {
      const pair = source[index + 1] === "|";
      cut(pair ? "||" : "|", index + (pair ? 2 : 1));
      continue;
    }
    if (char === ";" || char === "\n" || char === "\r") {
      cut(char, index + (source[index + 1] === char && char !== "\n" ? 2 : 1));
      continue;
    }
    if (char === "&" && source[index + 1] === "&") {
      cut("&&", index + 2);
      continue;
    }
    append(char);
    index += 1;
  }
  segments.push({ text: current, start: begin, end: source.length, after: "" });
  return segments;
};

const cmd_segments = (source: string): Segment[] => {
  const segments: Segment[] = [];
  let begin = 0;
  let index = 0;
  let depth = 0;
  let quoted = false;
  let blank = true;
  const cut = (after: string, next: number) => {
    segments.push({ text: source.slice(begin, index), start: begin, end: index, after });
    index = next;
    begin = next;
    blank = true;
  };
  while (index < source.length) {
    const char = source[index] ?? "";
    if (blank && /^[ \t]*(?:rem(?=[\s.:]|$)|::)/i.test(source.slice(index, index + 8))) {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (!/\s/.test(char)) blank = false;
    if (char === '"') quoted = !quoted;
    else if (quoted && char !== "\n") {
      index += 1;
      continue;
    } else if (char === "^") {
      index += source[index + 1] === "\r" && source[index + 2] === "\n" ? 3 : 2;
      continue;
    } else if (char === "(") depth += 1;
    else if (char === ")" && depth > 0) depth -= 1;
    else if (char === "\n" || char === "\r") {
      quoted = false;
      if (depth === 0) {
        cut(char, index + 1);
        continue;
      }
    } else if (depth === 0 && (char === "&" || char === "|")) {
      const pair = source[index + 1] === char;
      cut(pair ? char + char : char === "&" ? ";" : "|", index + (pair ? 2 : 1));
      continue;
    }
    index += 1;
  }
  segments.push({ text: source.slice(begin), start: begin, end: source.length, after: "" });
  return segments;
};

const split_top_level = (source: string, split_pipes: boolean): string[] => {
  const parts: string[] = [];
  let current = "";
  for (const segment of scan_segments(source)) {
    current += segment.text;
    if (segment.after === "|" && !split_pipes) {
      current += "|";
      continue;
    }
    const text = current.trim();
    if (text) {
      parts.push(text);
    }
    current = "";
  }
  return parts;
};

export const statement_parts = (text: string, dialect: Dialect = "powershell"): StatementPart[] => {
  if (dialect === "posix") return statement_parts_posix(text);
  const parts: StatementPart[] = [];
  let elements: StatementElement[] = [];
  let joiner: StatementPart["joiner"] = "";
  let line = 1;
  let counted = 0;
  const line_at = (offset: number) => {
    for (let index = text.indexOf("\n", counted); index >= 0 && index < offset; index = text.indexOf("\n", index + 1)) line += 1;
    counted = Math.max(counted, offset);
    return line;
  };
  for (const segment of dialect === "cmd" ? cmd_segments(text) : scan_segments(text)) {
    const raw = text.slice(segment.start, segment.end);
    const lead = raw.length - raw.trimStart().length;
    if (segment.text.trim()) elements.push({ text: raw.trim(), start: segment.start + lead });
    if (segment.after === "|") continue;
    const first = elements[0];
    const last = elements.at(-1);
    if (first && last) {
      parts.push({ text: text.slice(first.start, last.start + last.text.length), start: first.start, line: line_at(first.start), joiner, elements });
    }
    elements = [];
    joiner = segment.after === "&&" || segment.after === "||" ? segment.after : "";
  }
  return parts;
};

const unquote = (text: string) => {
  const value = text.trim();
  const quoted = value.length > 1 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0];
  return quoted ? value.slice(1, -1) : value;
};

const expression_launch = /^(?:invoke-expression|iex)\s+(?:-command\s+)?([\s\S]+)$/i;

const word_text = (word: Word): string => {
  if (word.pieces.every((piece) => piece.kind === "text")) {
    return word.pieces.map((piece) => piece.kind === "text" ? piece.text : "").join("");
  }
  return word.raw;
};

type Payload = { text: string; cmd: boolean };

const nested_payloads = (statement: string): Payload[] => {
  const expression = expression_launch.exec(statement.trim());
  if (expression) {
    return [{ text: unquote(expression[1] ?? ""), cmd: false }];
  }
  const words = shell_words(statement.trim(), "powershell");
  const at = words[0]?.raw === "&" ? 1 : 0;
  const head = words[at];
  const exe = head ? (word_text(head).split(/[\\/]/).pop() ?? "").toLowerCase().replace(/\.exe$/, "") : "";
  if (exe !== "cmd" && exe !== "powershell" && exe !== "pwsh") return [];
  const rest = statement.trim().slice((head?.start ?? 0) + (head?.raw.length ?? 0));
  if (exe === "cmd") {
    const payload = /(?:^|\s)\/[ck]\s+([\s\S]*)$/i.exec(rest);
    return payload ? [{ text: plain_cmd(unquote(payload[1] ?? "")).replace(/(?<!&)&(?!&)/g, ";"), cmd: true }] : [];
  }
  const args = words.slice(at + 1).filter((word, index, all) => !word.op && !all[index - 1]?.op).map(word_text);
  const entry = powershell_entry(exe, args);
  if (!entry || entry.kind === "file") return [];
  const text = entry.kind === "encoded" ? Buffer.from(args[entry.at] ?? "", "base64").toString("utf16le") : args.slice(entry.at).join(" ");
  return text ? [{ text, cmd: false }] : [];
};

export type NestedStatement = Payload & { parent: number };

export const split_nested = (command: string, split_pipes: boolean, cmd = false): NestedStatement[] => {
  const statements: NestedStatement[] = [];
  const pending: NestedStatement[] = [{ text: command, cmd, parent: -1 }];
  for (let source = pending.shift(); source; source = pending.shift()) {
    for (const text of split_top_level(source.text, split_pipes)) {
      const { cmd } = source;
      const parent = statements.push({ text, cmd, parent: source.parent }) - 1;
      const groups = inner_groups(text).map((inner, index) => ({ text: inner, cmd: cmd && !(index === 0 && /^for\s/i.test(text)) }));
      pending.push(...[...groups, ...nested_payloads(text)].map((inner) => ({ ...inner, parent })));
    }
  }
  return statements;
};

const split_recursive = (command: string, split_pipes: boolean): string[] => split_nested(command, split_pipes).map((statement) => statement.text);

export const split_statements = (command: string, dialect: Dialect = "powershell"): string[] => (dialect === "posix" ? split_statements_posix(command) : split_recursive(command, true));

export const split_pipelines = (command: string, dialect: Dialect = "powershell"): string[] => (dialect === "posix" ? split_pipelines_posix(command) : split_recursive(command, false));
