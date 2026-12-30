import { estimate_tokens, token_prefix } from "../../context/estimate.ts";

export type TextWindow = { start_line: number; end_line: number; total_lines: number; content: string; truncated: boolean };

const line_cut = " ...[line truncated]";

export const text_window = (text: string, start_line: number, limit: number | null, max_tokens: number): TextWindow => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const total_lines = lines.length;
  const start = Math.max(1, start_line);
  const last = limit === null ? total_lines : Math.min(total_lines, start + Math.max(1, limit) - 1);
  const selected: string[] = [];
  let tokens = 0;
  let truncated = false;
  for (let number = start; number <= last; number += 1) {
    const line = lines[number - 1] ?? "";
    const rendered = `${number}: ${line}`;
    const cost = estimate_tokens(rendered) + 1;
    if (tokens + cost > max_tokens) {
      truncated = true;
      if (!selected.length) {
        selected.push(`${token_prefix(rendered, max_tokens - estimate_tokens(line_cut))}${line_cut}`);
      }
      break;
    }
    selected.push(rendered);
    tokens += cost;
  }
  return { start_line: start, end_line: start + selected.length - 1, total_lines, content: selected.join("\n"), truncated };
};
