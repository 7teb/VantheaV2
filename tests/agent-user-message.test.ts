import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { AgentEvent } from "../shared/events.ts";
import { task_text } from "../electron/agents/delegation.ts";
import { on_agent_event } from "../electron/agents/live.ts";
import { user_note } from "../electron/agents/prompt.ts";
import { take_agent_notes } from "../electron/agents/reports.ts";
import { cancel_agent, message_agent_as_user, type StartedRun } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { human_requests_of, set_authorization } from "../electron/permissions/context.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { claude_runtime, set_claude_runtime } from "../electron/claude/runtime.ts";
import type { ToolResult } from "../electron/tools/types.ts";
import type { TurnNote } from "../electron/turn/session.ts";
import { init, result, text_response, tool_response } from "./claude-frames.ts";
import { claude_harness, fake_runtime, make_tool } from "./claude-turn-kit.ts";
import { deploy, finished, routes, start_interrupt_kit, steps_of, stop_interrupt_kit, tool, tools, until_stopped, wait_for } from "./interrupt-kit.ts";

const releases: (() => void)[] = [];

const read: AgentEvent[] = [];

const record = (run: StartedRun) => get_agent(run.agent.agent_id)!;

before(async () => {
  await start_interrupt_kit();
});

after(stop_interrupt_kit);

beforeEach(() => {
  releases.length = 0;
  read.length = 0;
  tools.splice(0);
  tools.push(
    tool("held", (ctx) =>
      Promise.race([
        until_stopped(ctx),
        new Promise<ToolResult>((resolve) => releases.push(() => resolve({ status: "done", text: "held result", view: null }))),
      ]),
    ),
  );
});

on_agent_event((event) => {
  if (event.type === "steer") {
    read.push(event);
  }
});

const held_call = [{ id: "a", name: "held", args: {} }];

for (const route of routes) {
  test(`${route.name}: the user's message reaches only its agent, at the next round, and shows as read there`, async () => {
    const { run, server } = deploy(`user ${route.name}`, route.model, [route.calls(held_call), route.answer("ok")]);
    const other = deploy(`other ${route.name}`, route.model, [route.calls(held_call), route.answer("ok")], { name: "Other", chat_id: run.agent.chat_id });
    await wait_for(() => releases.length === 2, "the held tools");
    assert.equal(message_agent_as_user(record(run), run.run.run_id, "Look at the lexer too.", "s1"), true);
    assert.equal(read.length, 0);
    releases.forEach((release) => release());
    await finished(run);
    await finished(other.run);
    const last = (JSON.parse(server.bodies[1] ?? "[]") as { content: string }[]).at(-1);
    assert.match(last?.content ?? "", /^\[The user, the human you all work for[\s\S]*Look at the lexer too\.$/);
    assert.deepEqual(read.map((event) => (event.type === "steer" ? [event.run_id, event.steer_id, event.text] : [])), [[run.run.run_id, "s1", "Look at the lexer too."]]);
    assert.ok(!other.server.bodies.some((body) => body.includes("lexer")));
    assert.ok(!take_agent_notes(run.agent.chat_id).some((note) => note.content.includes("lexer")));
  });
}

const [router] = routes;
assert.ok(router);

test("a message to an older run or an ended agent is refused, and one a stopped run never read stays between the user and that agent", async () => {
  const { run } = deploy("ended", router.model, [router.calls(held_call), router.answer("ok")]);
  await wait_for(() => releases.length === 1, "the held tool");
  assert.equal(message_agent_as_user(record(run), "run_other", "hi", "s2"), false);
  assert.equal(message_agent_as_user(record(run), run.run.run_id, "never read", "s3"), true);
  cancel_agent(record(run));
  await wait_for(() => !steps_of(run).length, "the end of the run");
  assert.equal(message_agent_as_user(record(run), run.run.run_id, "too late", "s4"), false);
  assert.ok(!take_agent_notes(run.agent.chat_id).some((note) => note.content.includes("never read")));
});

test("the review gets the message as the user's words for that agent, also after a new main turn, and never as an instruction of the main agent", async () => {
  const { run } = deploy("review", router.model, [router.calls(held_call), router.answer("ok")]);
  await wait_for(() => releases.length === 1, "the held tool");
  message_agent_as_user(record(run), run.run.run_id, "You may delete build/.", "s5");
  set_authorization(run.agent.chat_id, []);
  const [request] = human_requests_of(run.agent.chat_id);
  assert.match(request?.text ?? "", /directly to sub-agent "Worker" \(.+\) and meant for its actions only:\nYou may delete build\/\.$/);
  const steps = [{ id: "1", round: 0, kind: "steer" as const, text: "from main" }, { id: "2", round: 0, kind: "steer" as const, text: "from user", steer_id: "s5" }];
  assert.equal(task_text("task", steps, [{ from: "user", steer_id: "s6", at: 0, text: "unread" }], "MAIN:"), "task\n\nMAIN:\nfrom main");
  cancel_agent(record(run));
});

test("on the Claude plan the message goes in as the user's own and is marked as read", async () => {
  const previous = claude_runtime();
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  try {
    let notes: TurnNote[] = [];
    const h = claude_harness([make_tool("read", async () => {
      notes = [user_note({ from: "user", steer_id: "s7", at: 5, text: "Look at the lexer too." })];
      return { status: "done", text: "ok", view: null };
    })], { take_notes: () => notes.splice(0) });
    const turn = run_claude_turn(h.session, h.input);
    const query = await fake.opened();
    await query.next_push();
    query.send(init("sess"), ...tool_response("m1", [{ id: "toolu_1", name: "read", input: {} }]));
    await query.call("read", {}, "toolu_1");
    const pushed = await query.next_push();
    assert.equal(pushed.isSynthetic, undefined);
    assert.match(JSON.stringify(pushed.message.content), /Look at the lexer too\./);
    assert.deepEqual(h.events.flatMap((event) => (event.type === "steer" ? [[event.steer_id, event.pushed_at, event.text]] : [])), [["s7", 5, "Look at the lexer too."]]);
    query.send(...text_response("m2", "done"), result());
    query.finish();
    await turn;
  } finally {
    set_claude_runtime(previous);
  }
});
