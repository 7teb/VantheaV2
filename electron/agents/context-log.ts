import fs from "node:fs";
import fsp from "node:fs/promises";
import type { ApiMessage } from "../model/types.ts";
import { as_array, as_number, as_record, error_code } from "../storage/coerce.ts";
import { write_file_atomic, write_file_atomic_sync } from "../storage/json-file.ts";

export type ContextLog = { start: (messages: ApiMessage[]) => Promise<void>; save: (messages: ApiMessage[]) => void; started: () => Promise<void>; drop: () => Promise<void> };

const parts_of = (message: ApiMessage): unknown[] => [
  message,
  message.content,
  ...(Array.isArray(message.content) ? message.content : []),
  ...(message.role === "assistant" ? [message.tool_calls, message.reasoning_details, message.reasoning] : []),
];

const same_parts = (before: unknown[] | undefined, after: unknown[]): boolean => before?.length === after.length && after.every((part, index) => part === before[index]);

const log_line = (length: number, set: [number, ApiMessage][]): string => `${JSON.stringify({ length, set })}\n`;

const whole_line = (messages: ApiMessage[]): string => log_line(messages.length, messages.map((message, index) => [index, message]));

export const create_context_log = (file: string): ContextLog => {
  let written: unknown[][] | null = null;
  let starting: Promise<void> | null = null;
  let queued: ApiMessage[] | null = null;
  const save = (messages: ApiMessage[]) => {
    if (starting) {
      queued = messages;
      return;
    }
    const next = messages.map(parts_of);
    try {
      if (!written) {
        write_file_atomic_sync(file, whole_line(messages));
      } else {
        const before = written;
        const changed = messages.flatMap((message, index): [number, ApiMessage][] => (same_parts(before[index], next[index]) ? [] : [[index, message]]));
        if (!changed.length && before.length === next.length) {
          return;
        }
        fs.appendFileSync(file, log_line(messages.length, changed), "utf8");
      }
      written = next;
    } catch (error) {
      written = null;
      console.error(`[agents] saving the working context to ${file} failed, the next save writes it whole:`, error);
    }
  };
  const write_first = async (messages: ApiMessage[]) => {
    const next = messages.map(parts_of);
    try {
      await write_file_atomic(file, whole_line(messages));
      written = next;
    } catch (error) {
      console.error(`[agents] starting the working context in ${file} failed, the next save writes it whole:`, error);
    }
    starting = null;
    if (queued) {
      save(queued);
      queued = null;
    }
  };
  return {
    start: (messages) => {
      starting = write_first(messages);
      return starting;
    },
    save,
    started: () => starting ?? Promise.resolve(),
    drop: async () => {
      try {
        await fsp.rm(file, { force: true, maxRetries: 5, retryDelay: 50 });
      } catch (error) {
        console.error(`[agents] deleting the working context ${file} failed, it holds the same messages as the saved context:`, error);
      }
    },
  };
};

export const read_context_log = async (file: string): Promise<unknown[] | null> => {
  let text: string;
  try {
    text = await fsp.readFile(file, "utf8");
  } catch (error) {
    if (error_code(error) === "ENOENT") {
      return null;
    }
    throw error;
  }
  let messages: unknown[] | null = null;
  for (const [index, line] of text.split("\n").entries()) {
    if (!line) {
      continue;
    }
    try {
      const record = as_record(JSON.parse(line));
      const next: unknown[] = messages ?? [];
      for (const [at, message] of as_array(record.set) as [number, unknown][]) {
        next[at] = message;
      }
      next.length = as_number(record.length, next.length);
      messages = next;
    } catch (error) {
      console.warn(`[agents] line ${index + 1} of the working context ${file} was cut off, the lines before it are used:`, error);
      break;
    }
  }
  return messages;
};

export const close_open_calls = (messages: ApiMessage[], text: (call_id: string) => string): ApiMessage[] => {
  const at = messages.findLastIndex((message) => message.role === "assistant" && Boolean(message.tool_calls?.length));
  const assistant = messages[at];
  if (!assistant || assistant.role !== "assistant" || !assistant.tool_calls) {
    return messages;
  }
  const after = messages.slice(at + 1);
  const answered = new Map(after.flatMap((message) => (message.role === "tool" ? [[message.tool_call_id, message] as const] : [])));
  if (assistant.tool_calls.every((call) => answered.has(call.id))) {
    return messages;
  }
  const results: ApiMessage[] = assistant.tool_calls.map((call) => answered.get(call.id) ?? { role: "tool", tool_call_id: call.id, content: text(call.id) });
  return [...messages.slice(0, at + 1), ...results, ...after.filter((message) => message.role !== "tool")];
};
