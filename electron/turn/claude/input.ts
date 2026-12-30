import { randomUUID } from "node:crypto";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ApiMessage } from "../../model/types.ts";
import { deliver_input, inject_steers } from "../loop.ts";
import type { TurnSession } from "../session.ts";
import { message_blocks, type UserBlock } from "./content.ts";
import type { Rounds } from "./rounds.ts";

type Sender = "opening" | "user" | "app";

export type Priority = "now" | "next";

export type InputChannel = {
  prompt: AsyncIterable<SDKUserMessage>;
  send: (blocks: UserBlock[], sender: Sender, priority?: Priority, messages?: ApiMessage[]) => void;
  command: (text: string) => void;
  acknowledge: (uuids: readonly string[]) => void;
  pending: () => boolean;
  unread: () => ApiMessage[];
  end: () => void;
};

export type Feeder = {
  push: (messages: ApiMessage[], priority?: Priority) => void;
  deliver: (round: number, before: ApiMessage[], priority: Priority) => Promise<void>;
  poll: (round: number) => Promise<boolean>;
  steers: (round: number) => Promise<boolean>;
  serial: <T>(work: () => Promise<T>) => Promise<T>;
};

export const create_input_channel = (): InputChannel => {
  const buffer: SDKUserMessage[] = [];
  const pending = new Map<string, ApiMessage[]>();
  let waiting: ((result: IteratorResult<SDKUserMessage>) => void) | null = null;
  let ended = false;

  const deliver = (message: SDKUserMessage) => {
    if (ended) {
      return;
    }
    const resolve = waiting;
    if (resolve) {
      waiting = null;
      resolve({ done: false, value: message });
      return;
    }
    buffer.push(message);
  };

  const end = () => {
    ended = true;
    const resolve = waiting;
    waiting = null;
    resolve?.({ done: true, value: undefined });
  };

  const iterator: AsyncIterator<SDKUserMessage> = {
    next: () => {
      const message = buffer.shift();
      if (message) {
        return Promise.resolve({ done: false, value: message });
      }
      if (ended) {
        return Promise.resolve({ done: true, value: undefined });
      }
      return new Promise((resolve) => {
        waiting = resolve;
      });
    },
    return: () => {
      end();
      return Promise.resolve({ done: true, value: undefined });
    },
  };

  return {
    prompt: { [Symbol.asyncIterator]: () => iterator },
    send: (blocks, sender, priority = "next", messages = []) => {
      const uuid = randomUUID();
      if (sender !== "opening") {
        pending.set(uuid, messages);
      }
      deliver({
        type: "user",
        message: { role: "user", content: blocks },
        parent_tool_use_id: null,
        uuid,
        client_composed: true,
        ...(sender === "opening" ? {} : { priority }),
        ...(sender === "app" ? { isSynthetic: true } : {}),
      });
    },
    command: (text) => deliver({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, uuid: randomUUID() }),
    acknowledge: (uuids) => {
      for (const uuid of uuids) {
        pending.delete(uuid);
      }
    },
    pending: () => pending.size > 0,
    unread: () => [...pending.values()].flat(),
    end,
  };
};

const sender_of = (message: ApiMessage): Sender => (message.role === "user" && message.steer ? "user" : "app");

const by_sender = (messages: ApiMessage[]): { sender: Sender; blocks: UserBlock[]; messages: ApiMessage[] }[] => {
  const groups: { sender: Sender; blocks: UserBlock[]; messages: ApiMessage[] }[] = [];
  for (const message of messages) {
    const sender = sender_of(message);
    const last = groups.at(-1);
    if (last?.sender === sender) {
      last.blocks.push(...message_blocks(message));
      last.messages.push(message);
    } else {
      groups.push({ sender, blocks: message_blocks(message), messages: [message] });
    }
  }
  return groups;
};

export const create_feeder = (session: TurnSession, channel: InputChannel, rounds: Rounds, closing: () => boolean): Feeder => {
  const tasks: (() => Promise<void>)[] = [];
  let draining = false;

  const drain = async () => {
    draining = true;
    for (let task = tasks.shift(); task; task = tasks.shift()) {
      await task();
    }
    draining = false;
  };

  const serial = <T>(work: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      tasks.push(() => work().then(resolve, reject));
      if (!draining) {
        void drain();
      }
    });

  const push = (messages: ApiMessage[], priority: Priority = "next") => {
    if (!messages.length) {
      return;
    }
    for (const group of by_sender(messages)) {
      channel.send(group.blocks, group.sender, priority, group.messages);
    }
    rounds.hold(messages);
  };

  const feed = (collect: (scratch: ApiMessage[]) => Promise<unknown>) =>
    serial(async () => {
      if (closing()) {
        return false;
      }
      const scratch: ApiMessage[] = [];
      await collect(scratch);
      push(scratch);
      return scratch.length > 0;
    });

  return {
    push,
    poll: (round) => feed((scratch) => deliver_input(session, round, scratch)),
    steers: (round) => feed((scratch) => inject_steers(session, round, scratch)),
    deliver: async (round, before, priority) => {
      const scratch = [...before];
      await deliver_input(session, round, scratch);
      push(scratch, priority);
    },
    serial,
  };
};
