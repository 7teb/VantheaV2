export type LineSpan = { first: number; last: number };

const line_breaks = (text: string): number => text.split("\n").length - 1;

export const selected_lines = (before: string, selected: string): LineSpan | null => {
  if (!selected.trim()) {
    return null;
  }
  const first = 1 + line_breaks(before);
  return { first, last: first + line_breaks(selected) - (selected.endsWith("\n") ? 1 : 0) };
};

export const add_reference = (draft: string, path: string, { first, last }: LineSpan): string => {
  const longest_run = Math.max(0, ...(path.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest_run + 1);
  const reference = `${fence}${path.startsWith("`") ? " " : ""}${path}#L${first}${first === last ? "" : `-L${last}`}${fence}`;
  if (draft.trimEnd().endsWith(reference)) {
    return draft;
  }
  return `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${reference} `;
};
