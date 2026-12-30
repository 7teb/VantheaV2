import type { TurnSession } from "../session.ts";
import type { Round, Rounds, StartUsage } from "./rounds.ts";

export type TextKind = "text" | "thinking";

type Shown = "text" | "reasoning";

export type TextBlock = { kind: TextKind; shown: Shown; delivered: string; complete: boolean };

export type Block = TextBlock | { kind: "tool"; position: number } | { kind: "redacted" } | { kind: "other" };

export type Response = { round: Round; blocks: Map<number, Block>; texts: TextBlock[]; seen: Record<TextKind, number>; text_at: number | null; aborted: boolean; gone: boolean };

export type Responses = {
  enter: (id: string, usage: StartUsage | null) => Response;
  find: (id: string) => Response | null;
  name: (uuid: string, response: Response) => void;
  open_text: (response: Response, kind: TextKind) => TextBlock;
  append: (response: Response, block: TextBlock, delta: string) => void;
  complete_text: (response: Response, kind: TextKind, text: string, aborted: boolean) => void;
  show_lone_note: (response: Response) => void;
  supersede: (uuids: string[]) => void;
  request_retried: (attempt: number, max: number, reason: string, wait_ms: number) => void;
};

const replaced_reason = "stream_interrupted";

const block_shown = (kind: TextKind, follows_block: boolean): Shown => (kind === "text" || follows_block ? "text" : "reasoning");

const follows_block = (response: Response): boolean => [...response.blocks.values()].some((block) => block.kind !== "redacted");

const holds_text = (response: Response): boolean => response.texts.some((block) => block.kind === "text" && block.complete && block.delivered.trim() !== "");

const holds_thought = (response: Response): boolean => response.texts.some((block) => block.shown === "reasoning" && block.delivered !== "");

const calls_tool = (response: Response): boolean => [...response.blocks.values()].some((block) => block.kind === "tool");

const shown_text = (response: Response, shown: Shown): string => response.texts.flatMap((block) => (block.shown === shown ? [block.delivered] : [])).join("");

const joined_answers = (responses: Response[]): Response[][] => {
  const answers: Response[][] = [];
  for (const [index, response] of responses.entries()) {
    if (index > 0 && responses[index - 1].aborted) {
      answers.at(-1)?.push(response);
    } else {
      answers.push([response]);
    }
  }
  return answers;
};

export const create_responses = (session: TurnSession, rounds: Rounds): Responses => {
  const by_id = new Map<string, Response>();
  const by_uuid = new Map<string, Response>();
  const entered: Response[] = [];
  let latest: Response | null = null;
  let parts: Response[] = [];

  const separator = (response: Response): string => {
    const at = parts.indexOf(response);
    const before = parts[(at < 0 ? parts.length : at) - 1];
    return before && !before.aborted ? "\n\n" : "";
  };

  const show = (response: Response, shown: Shown, delta: string) => {
    if (shown === "reasoning") {
      response.round.callbacks.on_reasoning(delta);
    } else if (delta) {
      const first = response.text_at === null;
      response.text_at ??= response.round.text.length;
      response.round.callbacks.on_text(first ? `${separator(response)}${delta}` : delta);
    }
  };

  const redraw = () => {
    rounds.retry(rounds.number(), 1, 1, replaced_reason, 0);
    const visible = latest && !latest.gone && !parts.includes(latest) ? [...parts, latest] : parts;
    for (const answer of joined_answers(visible)) {
      for (const [index, response] of answer.filter(holds_thought).entries()) {
        show(response, "reasoning", `${index ? "\n\n" : ""}${shown_text(response, "reasoning")}`);
      }
      for (const response of answer) {
        response.text_at = null;
        show(response, "text", shown_text(response, "text"));
      }
    }
  };

  const reveal = (response: Response, shown: Shown, delta: string) => {
    const joins = shown === "text" && delta && response.text_at === null && parts.at(-1)?.aborted && holds_thought(response) && !calls_tool(response);
    if (joins) {
      redraw();
    } else {
      show(response, shown, delta);
    }
  };

  const replace_round = (round: Round) => {
    const kept = entered.filter((response) => response.round === round && !response.gone);
    rounds.retry(round.number, 1, 1, replaced_reason, 0);
    if (!latest || !kept.length) {
      return;
    }
    for (const response of kept) {
      response.round = latest.round;
    }
    parts = [...kept, ...parts];
    redraw();
  };

  const settle = () => {
    if (!latest || latest.round !== rounds.open()) {
      parts = [];
      return;
    }
    if (latest.gone || parts.includes(latest)) {
      return;
    }
    const unfinished = latest.texts.some((block) => !block.complete && block.delivered);
    if (holds_text(latest)) {
      latest.texts = latest.texts.filter((block) => block.complete);
      parts.push(latest);
      if (unfinished) {
        redraw();
      }
      return;
    }
    latest.gone = true;
    if (parts.length && latest.texts.some((block) => block.delivered)) {
      redraw();
    }
  };

  return {
    enter: (id, usage) => {
      settle();
      const round = parts.length ? rounds.resume(usage) : rounds.begin(usage);
      latest = { round, blocks: new Map(), texts: [], seen: { text: 0, thinking: 0 }, text_at: null, aborted: false, gone: false };
      entered.push(latest);
      by_id.set(id, latest);
      return latest;
    },
    find: (id) => by_id.get(id) ?? null,
    name: (uuid, response) => {
      by_uuid.set(uuid, response);
    },
    open_text: (response, kind) => {
      const block: TextBlock = { kind, shown: block_shown(kind, follows_block(response)), delivered: "", complete: false };
      response.texts.push(block);
      return block;
    },
    append: (response, block, delta) => {
      block.delivered += delta;
      reveal(response, block.shown, delta);
    },
    complete_text: (response, kind, text, aborted) => {
      const order = response.seen[kind];
      response.seen[kind] += 1;
      const streamed = response.texts.filter((block) => block.kind === kind)[order];
      const block: TextBlock = streamed ?? { kind, shown: block_shown(kind, order > 0), delivered: "", complete: true };
      block.complete = true;
      if (!streamed) {
        response.texts.push(block);
      }
      if (kind === "text") {
        response.aborted = aborted;
      }
      if (!text.startsWith(block.delivered)) {
        console.warn(`[claude] a ${kind} block of round ${response.round.number} in chat ${session.chat_id} differs from its streamed text, keeping the streamed text`);
        return;
      }
      const rest = text.slice(block.delivered.length);
      if (rest) {
        block.delivered = text;
        reveal(response, block.shown, rest);
      }
    },
    show_lone_note: (response) => {
      const [block, ...others] = response.texts.filter((entry) => entry.kind === "thinking");
      if (!calls_tool(response) || block?.shown !== "reasoning" || others.length > 0 || !block.delivered.trim()) {
        return;
      }
      if (parts.some(holds_thought) || (parts.at(-1)?.aborted && response.text_at !== null)) {
        return;
      }
      block.shown = "text";
      const at = response.text_at ?? response.round.text.length;
      response.text_at = at;
      rounds.reasoning_to_text(at);
    },
    supersede: (uuids) => {
      const replaced = new Set(uuids.flatMap((uuid) => by_uuid.get(uuid) ?? []).filter((response) => !response.gone));
      for (const response of replaced) {
        response.gone = true;
      }
      parts = parts.filter((part) => !part.gone);
      const replaced_rounds = new Set([...replaced].map((response) => response.round));
      for (const round of replaced_rounds) {
        if (round === latest?.round) {
          redraw();
        } else {
          replace_round(round);
        }
      }
    },
    request_retried: (attempt, max, reason, wait_ms) => {
      settle();
      const open = rounds.open();
      if (parts.length) {
        rounds.drop_drafts();
      }
      rounds.retry(open && !parts.length ? open.number : rounds.number() + 1, attempt, max, reason, wait_ms);
    },
  };
};
