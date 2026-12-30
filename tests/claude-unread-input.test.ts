import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { SteerMessage } from "../shared/chat.ts";
import { set_claude_runtime, type ClaudeSessionRef } from "../electron/claude/runtime.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import type { Tool } from "../electron/tools/types.ts";
import { claude_session_resumable } from "../electron/turn/claude/sessions.ts";
import { run_claude_turn, type ClaudeTurnInput } from "../electron/turn/claude/drive.ts";
import type { TurnNote, TurnSession } from "../electron/turn/session.ts";
import { steer_message } from "../electron/turn/user-input.ts";
import { claude_harness, claude_model, fake_runtime, make_tool, test_hooks, transcript, until, type ClaudeHarness, type FakeQuery, type FakeRuntime } from "./claude-turn-kit.ts";
import { error_result, init, lifecycle, result, start, system, text_response, tool_response } from "./claude-frames.ts";
import { until_stopped } from "./interrupt-kit.ts";

const stored: ClaudeSessionRef = { session_id: "sess-old", cwd: "C:/project", through_message_id: "turn-0" };

const picture = "data:image/png;base64,AAAA";

const blocks = (message: SDKUserMessage) => {
  const content = message.message.content;
  assert.ok(Array.isArray(content));
  return content.map((block) => (block.type === "text" ? block.text : block.type));
};

const start_fake = (): FakeRuntime => {
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  return fake;
};

const user = (content: ApiMessage["content"]): ApiMessage => ({ role: "user", content: content ?? "" });

const history = (...later: ApiMessage[]): ApiMessage[] => [{ role: "system", content: "system prompt" }, user("earlier question"), { role: "assistant", content: "earlier answer" }, ...later];

const stopped_note = user("[The user stopped the previous turn before it finished.]");

const begin = (tools: Tool[], over: Partial<TurnSession>, input: Partial<ClaudeTurnInput>) => {
  const fake = start_fake();
  const h = claude_harness(tools, over, input);
  return { fake, h, done: run_claude_turn(h.session, h.input) };
};

const last_saved = (h: ClaudeHarness): ClaudeSessionRef => {
  const ref = h.saved.at(-1);
  assert.ok(ref);
  return ref;
};

const next_turn = async (ref: ClaudeSessionRef, api_messages: ApiMessage[], over: Partial<ClaudeTurnInput> = {}): Promise<{ query: FakeQuery; h: ClaudeHarness; fake: FakeRuntime; finish: () => Promise<void> }> => {
  const { fake, h, done } = begin([], { message_id: "turn-2" }, { api_messages, fresh_count: 2, stored: ref, previous_turn_id: "turn-1", turn_id: "turn-2", ...over });
  const query = await fake.opened();
  return {
    query,
    h,
    fake,
    finish: async () => {
      query.send(init("sess-old"), ...text_response("m9", "ok"), result());
      await done;
    },
  };
};

type Queued = { steers: SteerMessage[]; notes: TurnNote[] };

const two_calls = async (queued: Queued) => {
  const read = make_tool("read_file", async () => ({ status: "done", text: "file text", view: null }));
  const long = make_tool("run_command", async ({ ctx }) => until_stopped(ctx));
  const { fake, h, done } = begin(
    [read, long],
    { steers: { next: () => queued.steers[0] ?? null, noted: async () => [], take: () => void queued.steers.shift() }, take_notes: () => queued.notes.splice(0) },
    { stored, previous_turn_id: "turn-0", api_messages: history(user("start the job")) },
  );
  const query = await fake.opened();
  await query.next_push();
  query.send(init("sess-old"), ...tool_response("m1", [{ id: "a", name: "read_file", input: {} }, { id: "b", name: "run_command", input: {} }]));
  return { h, done, query };
};

const steer = (): SteerMessage => ({ id: "steer-1", text: "NEVER touch the config folder", at: 5, attachments: [] });

const report: TurnNote = { kind: "notice", notice: "agent_report", text: "report", content: "Report of agent A: the tests fail" };

for (const [label, end] of [
  ["Stop", (h: ClaudeHarness) => h.controller.abort()],
  ["a crash of Claude Code", (_: ClaudeHarness, query: FakeQuery) => query.crash(new Error("Claude Code process exited with code 1"))],
] as const) {
  test(`a steer and a report Claude Code had only queued go out with the next turn after ${label}`, async (t) => {
    t.mock.method(console, "error", () => undefined);
    const queued: Queued = { steers: [], notes: [] };
    const { h, done, query } = await two_calls(queued);
    queued.steers.push(steer());
    queued.notes.push(report);
    await query.call("read_file", {}, "a");
    const running = query.call("run_command", {}, "b").catch(() => null);
    await until(() => query.pushed.length === 3, "the queued messages");
    end(h, query);
    await done;
    await running;
    const steered = String((await steer_message("NEVER touch the config folder", [], claude_model)).content);
    assert.deepEqual(last_saved(h), { ...stored, through_message_id: "turn-1", unread: { turn_id: "turn-1", texts: [steered, "Report of agent A: the tests fail"] } });
    assert.equal(query.interrupts, 1);

    const next = await next_turn(last_saved(h), [...h.api_messages, stopped_note, user("go on")]);
    assert.equal(next.query.options.resume, "sess-old");
    assert.deepEqual(blocks(await next.query.next_push()), [steered, "Report of agent A: the tests fail", "[The user stopped the previous turn before it finished.]", "go on"]);
    await next.finish();
    assert.deepEqual(next.h.saved, [{ ...stored, through_message_id: "turn-2" }]);
  });
}

test("a steer whose picture is still being read when the turn is stopped is not lost", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const queued: Queued = { steers: [steer()], notes: [] };
  let prepared: () => void = () => undefined;
  let preparing = false;
  const read = make_tool("read_file", async () => ({ status: "done", text: "file text", view: null }));
  const { fake, h, done } = begin(
    [read],
    {
      steers: {
        next: () => (preparing ? (queued.steers[0] ?? null) : null),
        noted: async () => [{ id: "gone.png", kind: "image" as const, name: "sketch.png", mime: "image/png", size: 1, vision_note: null }],
        take: () => {
          queued.steers.shift();
          prepared();
        },
      },
    },
    { stored, previous_turn_id: "turn-0", api_messages: history(user("start the job")) },
  );
  const taken = new Promise<void>((resolve) => {
    prepared = resolve;
  });
  const query = await fake.opened();
  await query.next_push();
  preparing = true;
  query.send(init("sess-old"), ...tool_response("m1", [{ id: "a", name: "read_file", input: {} }]));
  const called = query.call("read_file", {}, "a").catch(() => null);
  await taken;
  h.controller.abort();
  await done;
  await called;
  assert.equal(last_saved(h).unread?.texts.length, 1);
  assert.match(last_saved(h).unread?.texts[0] ?? "", /NEVER touch the config folder/);
});

test("what Claude Code has read is not sent again", async () => {
  const queued: Queued = { steers: [], notes: [] };
  const { h, done, query } = await two_calls(queued);
  queued.steers.push(steer());
  await query.call("read_file", {}, "a");
  const running = query.call("run_command", {}, "b").catch(() => null);
  await until(() => query.pushed.length === 2, "the queued steer");
  query.send(lifecycle(query.pushed[1]?.uuid ?? "", "started"), start("m2"));
  await until(() => transcript(h.events).steps.some((step) => step.kind === "steer"), "the steer");
  await new Promise((resolve) => setTimeout(resolve, 5));
  h.controller.abort();
  await done;
  await running;
  assert.deepEqual(h.saved, [{ ...stored, through_message_id: "turn-1" }]);
});

test("a queued steer keeps its picture in the next turn", async () => {
  const shown: ApiMessage = { role: "user", steer: true, content: [{ type: "text", text: "like this" }, { type: "image_url", image_url: { url: picture } }] };
  const next = await next_turn({ ...stored, through_message_id: "turn-1", unread: { turn_id: "turn-1", texts: ["like this"] } }, history(user("start the job"), user("like this"), shown, stopped_note, user("go on")));
  assert.deepEqual(blocks(await next.query.next_push()), ["like this", "image", "[The user stopped the previous turn before it finished.]", "go on"]);
  await next.finish();
});

test("a new session that replaces a missing one gets the unread steer only inside the carried conversation", async () => {
  const next = await next_turn({ ...stored, through_message_id: "turn-1", unread: { turn_id: "turn-1", texts: ["use the lexer"] } }, history(user("start the job"), user("use the lexer"), stopped_note, user("go on")));
  await next.query.next_push();
  next.query.send(error_result({ errors: ["No conversation found with session ID: sess-old"] }));
  const seeded = await next.fake.opened(2);
  const [handoff, ...rest] = blocks(await seeded.next_push());
  assert.equal(handoff?.split("use the lexer").length, 2);
  assert.deepEqual(rest, [stopped_note.content, "go on"]);
  seeded.send(init("sess-new"), ...text_response("m9", "ok"), result());
  await until(() => next.h.events.some((event) => event.type === "end"), "the end");
  assert.deepEqual(next.h.saved, [null, { session_id: "sess-new", cwd: "C:/project", through_message_id: "turn-2" }]);
});

const early_stops: [string, Partial<TurnSession>, (h: ClaudeHarness, fake: FakeRuntime) => Promise<void>][] = [
  ["before Claude Code has started", {}, async (h, fake) => {
    await (await fake.opened()).next_push();
    h.controller.abort();
  }],
  ["while the start hooks run", { hooks: test_hooks({ start: async () => new Promise<TurnNote[]>((resolve) => setTimeout(() => resolve([]), 20)) }) }, async (h, fake) => {
    await fake.opened();
    h.controller.abort();
  }],
];

for (const [label, over, stop] of early_stops) {
  test(`a resumed turn stopped ${label} keeps its session for the next turn`, async () => {
    const asked: ApiMessage = { role: "user", content: [{ type: "text", text: "look at this" }, { type: "image_url", image_url: { url: picture } }] };
    const { fake, h, done } = begin([], over, { stored, previous_turn_id: "turn-0", api_messages: history(asked) });
    await stop(h, fake);
    await done;
    const kept = last_saved(h);
    assert.deepEqual(kept, { ...stored, unread: { turn_id: "turn-1", texts: ["look at this"] } });
    assert.deepEqual(fake.deleted, []);
    assert.equal(claude_session_resumable(kept, "C:/project", "turn-1"), true);

    const next = await next_turn(kept, [...history(asked), stopped_note, user("look at that")]);
    assert.equal(next.query.options.resume, "sess-old");
    assert.deepEqual(blocks(await next.query.next_push()), ["look at this", "image", "[The user stopped the previous turn before it finished.]", "look at that"]);
    await next.finish();
    assert.deepEqual(next.fake.deleted, []);
    assert.deepEqual(next.h.saved, [{ ...stored, through_message_id: "turn-2" }]);
  });
}

test("a turn stopped before anything started keeps the session, also twice in a row", async () => {
  const fake = start_fake();
  const first = claude_harness([], {}, { stored, previous_turn_id: "turn-0", api_messages: history(user("first try")) });
  first.controller.abort();
  await run_claude_turn(first.session, first.input);
  const second = claude_harness([], {}, { stored: last_saved(first), previous_turn_id: "turn-1", turn_id: "turn-1b", fresh_count: 2, api_messages: history(user("first try"), stopped_note, user("second try")) });
  second.controller.abort();
  await run_claude_turn(second.session, second.input);
  assert.equal(fake.queries.length, 0);
  assert.deepEqual(last_saved(second), { ...stored, unread: { turn_id: "turn-1b", texts: ["first try", stopped_note.content, "second try"] } });
  const next = await next_turn(last_saved(second), history(user("first try"), stopped_note, user("second try"), stopped_note, user("third try")), { previous_turn_id: "turn-1b" });
  assert.deepEqual(blocks(await next.query.next_push()), ["first try", stopped_note.content, "second try", stopped_note.content, "third try"]);
  await next.finish();
});

test("a report taken by a turn that stopped before Claude Code started reaches the next turn once", async () => {
  const notes = [report];
  const { fake, h, done } = begin([], { take_notes: () => notes.splice(0) }, { stored, previous_turn_id: "turn-0", api_messages: history(user("go")) });
  await (await fake.opened()).next_push();
  h.controller.abort();
  await done;
  const next = await next_turn(last_saved(h), [...h.api_messages, stopped_note, user("go on")]);
  assert.deepEqual(blocks(await next.query.next_push()), ["go", report.content, stopped_note.content, "go on"]);
  await next.finish();
});

test("editing the message of a stopped turn resumes the session without the old text", async () => {
  const { fake, h, done } = begin([], {}, { stored, previous_turn_id: "turn-0", api_messages: history(user("with a tpyo")) });
  await fake.opened();
  h.controller.abort();
  await done;
  const next = await next_turn(last_saved(h), history(user("without a typo")), { previous_turn_id: "turn-0", fresh_count: 1 });
  assert.equal(next.query.options.resume, "sess-old");
  assert.deepEqual(blocks(await next.query.next_push()), ["without a typo"]);
  await next.finish();
});

test("a compaction after an early stop hands the unread message on to the turn after it", async () => {
  const kept: ClaudeSessionRef = { ...stored, unread: { turn_id: "turn-1", texts: ["look at this"] } };
  const { fake, h, done } = begin([], { message_id: "turn-c" }, { compact_only: true, stored: kept, previous_turn_id: "turn-1", turn_id: "turn-c", api_messages: history(user("look at this"), stopped_note) });
  const query = await fake.opened();
  assert.equal(query.options.resume, "sess-old");
  assert.equal((await query.next_push()).message.content, "/compact");
  query.send(init("sess-old"), system("status", { status: "compacting" }), system("compact_boundary", { compact_metadata: { trigger: "manual", pre_tokens: 9, post_tokens: 3 } }), result({ result: "" }));
  await done;
  assert.deepEqual(last_saved(h), { ...stored, through_message_id: "turn-c", unread: { turn_id: "turn-c", texts: ["look at this", stopped_note.content] } });
});

test("a session that breaks before it starts is still replaced by a new one", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const crashed = begin([], {}, { stored, previous_turn_id: "turn-0", api_messages: history(user("go")) });
  (await crashed.fake.opened()).crash(new Error("Claude Code process exited with code 1"));
  await crashed.done;
  assert.deepEqual(crashed.h.saved, []);
  assert.equal(claude_session_resumable(stored, "C:/project", "turn-1"), false);

  const refused = begin([], {}, { compact_only: true, stored, previous_turn_id: "turn-0", api_messages: history() });
  (await refused.fake.opened()).send(error_result({ errors: ["No conversation found with session ID: sess-old"] }));
  await refused.done;
  assert.deepEqual(refused.h.saved, [null]);
});

test("a Claude Code that cannot be started leaves the session as it was", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const fake = start_fake();
  fake.open_error = new Error("spawn claude.exe ENOENT");
  const h = claude_harness([], {}, { stored, previous_turn_id: "turn-0", api_messages: history(user("go")) });
  await run_claude_turn(h.session, h.input);
  assert.deepEqual(h.saved, [{ ...stored, unread: { turn_id: "turn-1", texts: ["go"] } }]);
});
