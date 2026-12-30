import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { AssistantMessage, AutoResume, Chat, UserMessage, UserOrigin } from "../shared/chat.ts";
import type { ClaudeLimit } from "../shared/claude.ts";
import type { ModelEntry } from "../shared/models.ts";
import { blocked_until, create_resumer, limited_message, type Resumer } from "../electron/auto-resume/resumer.ts";
import { assistant_message, user_message } from "./fixtures/legacy/harness.ts";

const start_ms = Date.parse("2026-12-23T17:00:00.000Z");
const minute = 60_000;
const hour = 60 * minute;
const iso = (ms: number) => new Date(ms).toISOString();

const opus = { id: "anthropic/claude-opus-5.6", label: "Claude Opus 5.6" } as ModelEntry;

const five_hours = (used: number, resets_ms: number | null): ClaudeLimit => ({ window: "five_hours", model: null, used, resets_at: resets_ms === null ? null : iso(resets_ms) });
const week = (used: number, resets_ms: number, model: string | null = null): ClaudeLimit => ({ window: "week", model, used, resets_at: iso(resets_ms) });

const limited = (id: string, resets_ms: number | null, over: Partial<AssistantMessage> = {}): AssistantMessage => ({
  ...assistant_message(id, "half done", "failed"),
  error: { kind: "claude_limit", message: "You've hit your limit", ...(resets_ms === null ? {} : { resets_at: iso(resets_ms) }) },
  ...over,
});

const asked = (id: string, origin: UserOrigin = "user"): UserMessage => ({ ...user_message(id, "build it"), origin });

type Kit = {
  resumer: Resumer;
  chat: Chat;
  on: boolean;
  on_plan: boolean;
  limits: ClaudeLimit[] | Error;
  usage_reads: number;
  launches: { chat_id: string; plan: boolean }[];
  during_check: () => void;
  lookup: () => Promise<void>;
  pending: () => AutoResume | undefined;
};

let kit: Kit;

const flush = async () => {
  for (let round = 0; round < 30; round += 1) {
    await Promise.resolve();
  }
};

const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= minute) {
    mock.timers.tick(Math.min(left, minute));
    await flush();
  }
};

const make_kit = (messages: Chat["messages"]): Kit => {
  const made = {
    chat: { id: "chat-1", messages, summary: null, questions: {}, archived: false } as unknown as Chat,
    on: true,
    on_plan: true,
    limits: [five_hours(3, start_ms + 6 * hour)],
    usage_reads: 0,
    launches: [],
    during_check: () => undefined,
    lookup: async () => undefined,
    pending: () => made.chat.auto_resume,
  } as unknown as Kit;
  made.resumer = create_resumer({
    enabled: () => made.on,
    metas: () => [made.chat],
    chat: async () => made.chat,
    plan_model: async () => (made.on_plan ? opus : null),
    usage: async () => {
      made.usage_reads += 1;
      made.during_check();
      await made.lookup();
      if (made.limits instanceof Error) {
        throw made.limits;
      }
      return { subscription: "max", limits: made.limits };
    },
    save: async (_chat_id, entry) => {
      made.chat = { ...made.chat, auto_resume: entry ?? undefined };
    },
    launch: async (chat_id, plan) => {
      made.launches.push({ chat_id, plan });
      return true;
    },
  });
  made.resumer.start();
  return made;
};

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: start_ms });
  for (const name of ["info", "warn", "error"] as const) {
    mock.method(console, name, () => undefined);
  }
  kit = make_kit([asked("u1"), limited("a1", start_ms + hour)]);
});

afterEach(() => {
  kit.resumer.stop();
  mock.timers.reset();
  mock.restoreAll();
});

test("a turn that ended at the Claude limit continues once, at the reset and not before", async () => {
  await kit.resumer.turn_ended("chat-1", "a1");
  assert.deepEqual(kit.pending(), { message_id: "a1", at: iso(start_ms + hour) });
  assert.equal(kit.usage_reads, 0);
  await pass(hour - minute);
  assert.deepEqual(kit.launches, []);
  await pass(minute);
  assert.deepEqual(kit.launches, [{ chat_id: "chat-1", plan: false }]);
  assert.equal(kit.pending(), undefined);
  await pass(3 * hour);
  assert.equal(kit.launches.length, 1);
});

test("a turn in plan mode continues in plan mode", async () => {
  kit.chat = { ...kit.chat, messages: [asked("u1"), limited("a1", start_ms + hour, { plan: true })] };
  await kit.resumer.turn_ended("chat-1", "a1");
  await pass(hour);
  assert.deepEqual(kit.launches, [{ chat_id: "chat-1", plan: true }]);
});

test("when the week is used up too, the chat waits for the later reset", async () => {
  await kit.resumer.turn_ended("chat-1", "a1");
  kit.limits = [five_hours(0, null), week(100, start_ms + 5 * hour), week(100, start_ms + 90 * hour, "Fable")];
  await pass(hour);
  assert.deepEqual(kit.launches, []);
  assert.deepEqual(kit.pending(), { message_id: "a1", at: iso(start_ms + 5 * hour) });
  kit.limits = [five_hours(0, null), week(0, start_ms + 170 * hour)];
  await pass(4 * hour);
  assert.equal(kit.launches.length, 1);
});

test("a limit without a reported reset time takes it from the plan usage, and an open plan is never continued in a loop", async () => {
  kit.chat = { ...kit.chat, messages: [asked("u1"), limited("a1", null)] };
  await kit.resumer.turn_ended("chat-1", "a1");
  assert.equal(kit.pending(), undefined);
  kit.limits = [five_hours(100, start_ms + 2 * hour)];
  await kit.resumer.turn_ended("chat-1", "a1");
  assert.equal(kit.pending()?.at, iso(start_ms + 2 * hour));
});

test("cancel, a newer message, an archived chat and a model off the Claude plan stop the resume", async () => {
  const changes: (() => void | Promise<void>)[] = [
    () => kit.resumer.set("chat-1", "a1", false),
    () => {
      kit.chat = { ...kit.chat, messages: [...kit.chat.messages, asked("u2"), assistant_message("a2", "answer", "done")] };
    },
    () => {
      kit.chat = { ...kit.chat, archived: true };
    },
    () => {
      kit.on_plan = false;
    },
    () => {
      kit.during_check = () => {
        kit.chat = { ...kit.chat, auto_resume: undefined };
      };
    },
    () => kit.resumer.clear_all(),
  ];
  for (const change of changes) {
    kit.resumer.stop();
    const now = Date.now();
    kit = make_kit([asked("u1"), limited("a1", now + hour)]);
    await kit.resumer.turn_ended("chat-1", "a1");
    assert.ok(kit.pending());
    await change();
    await pass(2 * hour);
    assert.deepEqual(kit.launches, []);
    assert.equal(kit.pending(), undefined);
  }
});

test("with the setting off nothing is armed by itself, but the card can still arm the chat", async () => {
  kit.on = false;
  await kit.resumer.turn_ended("chat-1", "a1");
  assert.equal(kit.pending(), undefined);
  await kit.resumer.set("chat-1", "a1", true);
  await pass(hour);
  assert.equal(kit.launches.length, 1);
});

test("a check that fails, as right after the PC wakes up, is repeated every minute before the chat continues", async () => {
  await kit.resumer.turn_ended("chat-1", "a1");
  kit.limits = new Error("offline");
  await pass(hour + 2 * minute);
  assert.deepEqual(kit.launches, []);
  assert.ok(kit.pending());
  kit.limits = [five_hours(0, null)];
  await pass(minute);
  assert.equal(kit.launches.length, 1);
});

test("after ten failed checks the turn starts anyway, so its own error shows in the chat", async () => {
  await kit.resumer.turn_ended("chat-1", "a1");
  kit.limits = new Error("offline");
  await pass(hour + 30 * minute);
  assert.equal(kit.usage_reads, 10);
  assert.equal(kit.launches.length, 1);
});

test("a reset that passed while the app was closed continues at the next start, once the tools are ready", async () => {
  kit.resumer.stop();
  kit = make_kit([asked("u1"), limited("a1", start_ms - 5 * hour)]);
  kit.resumer.stop();
  kit.chat = { ...kit.chat, auto_resume: { message_id: "a1", at: iso(start_ms - 5 * hour) } };
  await pass(10 * minute);
  assert.deepEqual(kit.launches, []);
  kit.resumer.start();
  await pass(minute);
  assert.equal(kit.launches.length, 1);
});

test("a slow reset lookup for an older turn does not drop the pending resume of the newer one", async () => {
  kit.chat = { ...kit.chat, messages: [asked("u1"), limited("a1", null), asked("u2", "agent_report"), limited("a2", start_ms + hour)], auto_resume: { message_id: "a2", at: iso(start_ms + hour) } };
  await kit.resumer.turn_ended("chat-1", "a1");
  assert.deepEqual(kit.pending(), { message_id: "a2", at: iso(start_ms + hour) });
});

for (const change of ["archive", "new message", "off plan"] as const) {
  test(`a chat that changes during the limit check does not continue (${change})`, async () => {
    await kit.resumer.turn_ended("chat-1", "a1");
    kit.during_check = () => {
      if (change === "archive") kit.chat = { ...kit.chat, archived: true };
      if (change === "new message") kit.chat = { ...kit.chat, messages: [...kit.chat.messages, asked("u2")] };
      if (change === "off plan") kit.on_plan = false;
    };
    await pass(hour);
    assert.equal(kit.usage_reads, 1);
    assert.deepEqual(kit.launches, []);
    assert.equal(kit.pending(), undefined);
  });
}

test("a chat does not continue when the app closes right after the limit check", async () => {
  await kit.resumer.turn_ended("chat-1", "a1");
  let reads = 0;
  let chat = kit.chat;
  Object.defineProperty(kit, "chat", {
    configurable: true,
    set: (next) => {
      chat = next;
    },
    get: () => {
      if (kit.usage_reads === 1 && ++reads === 1) kit.resumer.stop();
      return chat;
    },
  });
  await pass(hour);
  assert.equal(kit.usage_reads, 1);
  assert.deepEqual(kit.launches, []);
});

test("only the newest turn that failed at the Claude limit counts, never a scheduled run", () => {
  const chat = (messages: Chat["messages"]) => ({ messages }) as Chat;
  assert.equal(limited_message(chat([asked("u1"), limited("a1", null)]), "a1")?.id, "a1");
  assert.equal(limited_message(chat([asked("u1", "scheduled"), limited("a1", null)]), "a1"), null);
  assert.equal(limited_message(chat([asked("u1"), limited("a1", null, { status: "stopped" })]), "a1"), null);
  assert.equal(limited_message(chat([asked("u1"), limited("a1", null, { error: { kind: "claude_auth", message: "" } })]), "a1"), null);
  assert.equal(limited_message(null, "a1"), null);
});

test("a weekly limit of another model does not hold the chat back", () => {
  const usage = (limits: ClaudeLimit[]) => ({ subscription: "max", limits });
  assert.equal(blocked_until(usage([week(100, start_ms + hour, "Fable")]), opus, start_ms), null);
  assert.equal(blocked_until(usage([week(100, start_ms + hour, "Opus"), five_hours(99, start_ms + 3 * hour)]), opus, start_ms), start_ms + hour);
  assert.equal(blocked_until(usage([five_hours(100, start_ms - hour)]), opus, start_ms), start_ms + minute);
});

test("turning the switch off while the reset time is looked up saves no resume", async () => {
  for (const back_on of [false, true]) {
    kit.resumer.stop();
    kit = make_kit([asked("u1"), limited("a1", null)]);
    kit.limits = [five_hours(100, Date.now() + hour)];
    let release: () => void = () => undefined;
    const answer = new Promise<void>((resolve) => {
      release = resolve;
    });
    kit.lookup = () => answer;
    const ended = kit.resumer.turn_ended("chat-1", "a1");
    await flush();
    assert.equal(kit.usage_reads, 1);
    kit.on = false;
    await kit.resumer.clear_all();
    kit.on = back_on;
    release();
    await ended;
    assert.equal(kit.pending(), undefined);
    await pass(2 * hour);
    assert.deepEqual(kit.launches, []);
  }
});
