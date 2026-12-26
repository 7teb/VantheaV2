import assert from "node:assert/strict";
import { test } from "node:test";
import { claude_runtime, set_claude_runtime } from "../electron/claude/runtime.ts";
import type { ApiMessage, RoundRequest } from "../electron/model/types.ts";
import { ask_in_claude_fork } from "../electron/suggest/claude.ts";
import { parse_suggestion, suggestion_request } from "../electron/suggest/prompt.ts";
import { ask_in_round } from "../electron/suggest/round.ts";
import type { StreamFn, TurnSession } from "../electron/turn/session.ts";
import { init, result, text_response } from "./claude-frames.ts";
import { claude_harness, fake_runtime, make_tool, type FakeRuntime } from "./claude-turn-kit.ts";
import { model } from "./model-stream-harness.ts";

const conversation = (): ApiMessage[] => [
  { role: "system", content: "main system" },
  { role: "user", content: "review the parser" },
  { role: "assistant", content: "I found two bugs.", reasoning_details: [{ type: "reasoning.encrypted", data: "x" }] },
];

const read_tool = make_tool("read_file", async () => ({ status: "done", text: "", view: null }));

const round_session = (reply: Partial<Awaited<ReturnType<StreamFn>>>, sent: RoundRequest[]): TurnSession => ({
  ...claude_harness([read_tool]).session,
  model,
  effort: "high",
  cache_key: "chat-1",
  stream: async (request) => {
    sent.push(structuredClone(request));
    return { status: "done", content: "", reasoning: "", reasoning_details: [], tool_calls: [], finish_reason: "stop", usage: null, ...reply } as Awaited<ReturnType<StreamFn>>;
  },
});

const signal = () => new AbortController().signal;

test("the hidden request repeats the turn's conversation, tools, effort and cache key and leaves the conversation untouched", async () => {
  const sent: RoundRequest[] = [];
  const messages = conversation();
  assert.equal(await ask_in_round(round_session({ content: "Fix both bugs." }, sent), messages, suggestion_request, signal()), "Fix both bugs.");
  assert.deepEqual(messages, conversation());
  assert.deepEqual(sent[0].messages.slice(0, -1), conversation());
  assert.deepEqual(sent[0].messages.at(-1), { role: "user", content: suggestion_request });
  assert.deepEqual(sent[0].tools, [read_tool.spec]);
  assert.equal(sent[0].effort, "high");
  assert.equal(sent[0].cache_key, "chat-1");
});

test("a reply that calls a tool, is cut off or was cancelled suggests nothing", async () => {
  const call = { index: 0, id: "a", name: "read_file", arguments: "{}" };
  for (const reply of [{ content: "I will look", tool_calls: [call] }, { content: "Fix bo", finish_reason: "length" }, { content: "Fix", status: "cancelled" as const }]) {
    assert.equal(await ask_in_round(round_session(reply, []), conversation(), suggestion_request, signal()), "");
  }
});

test("NONE and an empty reply are no suggestion", () => {
  assert.equal(parse_suggestion(" NONE\n"), null);
  assert.equal(parse_suggestion("none."), null);
  assert.equal(parse_suggestion("  "), null);
  assert.equal(parse_suggestion("\nFix both bugs.\n"), "Fix both bugs.");
});

const with_runtime = async (body: (fake: FakeRuntime) => Promise<void>) => {
  const previous = claude_runtime();
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  try {
    await body(fake);
  } finally {
    set_claude_runtime(previous);
  }
};

const source = { session_id: "sess-main", cwd: "C:/project" };

test("on the Claude plan the request runs in an unsaved fork that lists the same tools but runs none", async () => {
  await with_runtime(async (fake) => {
    const h = claude_harness([read_tool]);
    const asked = ask_in_claude_fork(h.session, conversation(), source, suggestion_request, signal());
    const query = await fake.opened();
    assert.equal(query.options.resume, "sess-main");
    assert.equal(query.options.forkSession, true);
    assert.equal(query.options.persistSession, false);
    const client = await query.client();
    assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name), ["read_file"]);
    assert.equal((await query.call("read_file", {})).is_error, true);
    query.send(init("sess-side"), ...text_response("m1", "Fix both bugs."), result({ result: "Fix both bugs." }));
    assert.equal(await asked, "Fix both bugs.");
    assert.equal(query.closed, true);
    assert.deepEqual(h.events, []);
    assert.deepEqual(h.saved, []);
  });
});

test("a cancelled request closes its Claude fork", async () => {
  await with_runtime(async (fake) => {
    const controller = new AbortController();
    const asked = ask_in_claude_fork(claude_harness([]).session, conversation(), source, suggestion_request, controller.signal);
    const query = await fake.opened();
    controller.abort(new Error("new turn"));
    await assert.rejects(asked);
    assert.equal(query.closed, true);
  });
});
