import type { ClaudeSessionRef } from "../../claude/runtime.ts";
import type { ApiMessage } from "../../model/types.ts";
import type { ClaudeTurnInput } from "./drive.ts";
import type { Attempt } from "./outcomes.ts";

const plain_text = (message: ApiMessage): string => {
  const content = message.content ?? "";
  return typeof content === "string" ? content : content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
};

const with_unread = (ref: ClaudeSessionRef, turn_id: string, texts: string[], messages: ApiMessage[]): ClaudeSessionRef => ({
  ...ref,
  unread: { turn_id, texts: [...texts, ...messages.map(plain_text)] },
});

const unread_texts = (stored: ClaudeSessionRef, input: ClaudeTurnInput): string[] => (stored.unread && stored.unread.turn_id === input.previous_turn_id ? stored.unread.texts : []);

export const fresh_messages = (input: ClaudeTurnInput, base: number): ApiMessage[] => input.api_messages.slice(base - input.fresh_count, base);

export const unread_messages = (stored: ClaudeSessionRef, input: ClaudeTurnInput, base: number): ApiMessage[] => {
  const earlier = input.api_messages.slice(1, base - input.fresh_count);
  let end = earlier.length;
  return unread_texts(stored, input)
    .toReversed()
    .map((text): ApiMessage => {
      const at = earlier.findLastIndex((message, index) => index < end && message.role === "user" && plain_text(message) === text);
      if (at < 0) {
        return { role: "user", content: text };
      }
      end = at;
      return earlier[at];
    })
    .toReversed();
};

export const unsent_turn = (stored: ClaudeSessionRef, input: ClaudeTurnInput, base: number, opening: ApiMessage[]): ClaudeSessionRef =>
  with_unread(stored, input.turn_id, unread_texts(stored, input), [...fresh_messages(input, base), ...opening]);

export const started_session = ({ input, resume, shared }: Attempt, ref: ClaudeSessionRef): ClaudeSessionRef => {
  const texts = input.compact_only && resume ? unread_texts(resume, input) : [];
  return texts.length ? with_unread(ref, input.turn_id, texts, fresh_messages(input, shared.base)) : ref;
};

export const session_after = ({ input, resume, current, shared, channel, saved, unusable }: Attempt): ClaudeSessionRef | null => {
  if (unusable) {
    return null;
  }
  if (saved) {
    const waiting = channel.unread();
    return current && waiting.length ? with_unread({ ...current, through_message_id: input.turn_id }, input.turn_id, [], waiting) : null;
  }
  return resume ? unsent_turn(resume, input, shared.base, shared.opening ?? []) : null;
};
