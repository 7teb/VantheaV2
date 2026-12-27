import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { set_claude_runtime } from "../electron/claude/runtime.ts";
import type { Tool } from "../electron/tools/types.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { create_interrupts } from "../electron/turn/interrupt.ts";
import { claude_harness, ends, fake_runtime, make_tool, settle, transcript, until, type FakeQuery } from "./claude-turn-kit.ts";
import { assistant, delta, error_result, init, json_delta, lifecycle, result, start, stop, system, text_block, text_delta, text_response, thinking_block, thinking_delta, tool_block, tool_response, tool_use } from "./claude-frames.ts";
import { until_stopped } from "./interrupt-kit.ts";

const begin = (tools: Tool[]) => {
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const interrupts = create_interrupts();
  const inbox: string[] = [];
  const h = claude_harness(tools, {
    profile: "worker",
    interrupts,
    take_notes: () => {
      const taken = inbox.splice(0);
      interrupts.taken();
      return taken.map((text) => ({ kind: "steer" as const, text, content: `NOTE ${text}` }));
    },
    idle: async () => inbox.length > 0,
  });
  const done = run_claude_turn(h.session, h.input);
  const interrupt = (text: string) => {
    inbox.push(text);
    interrupts.request();
  };
  return { fake, h, done, interrupt };
};

const text_of = (message: SDKUserMessage | undefined): string => {
  const content = message?.message.content;
  return Array.isArray(content) ? content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n") : String(content ?? "");
};

const opened = async (fake: ReturnType<typeof fake_runtime>): Promise<FakeQuery> => {
  const query = await fake.opened();
  await query.next_push();
  query.send(init());
  return query;
};

const aborted = () => error_result({ terminal_reason: "aborted_streaming" });

test("an interrupt during the reasoning goes out as an immediate message and the cut response does not end the turn", async () => {
  const { fake, h, done, interrupt } = begin([]);
  const query = await opened(fake);
  query.send(start("m1"), thinking_block(0), thinking_delta(0, "wrong direction"), tool_block(1, "half", "work"), json_delta(1, '{"st'));
  await until(() => h.events.some((event) => event.type === "tool_draft"), "the draft");
  interrupt("Use the other file.");
  const sent = await query.next_push();
  assert.equal(sent.priority, "now");
  assert.match(text_of(sent), /was cut off[\s\S]*NOTE Use the other file\./);
  query.send(thinking_delta(0, " late"), stop(), aborted(), lifecycle(String(sent.uuid), "started"));
  await settle();
  assert.equal(ends(h.events).length, 0);
  assert.equal(query.interrupts, 0);
  query.send(...text_response("m2", "followed the new plan"), result());
  await done;
  assert.deepEqual(ends(h.events), [{ type: "end", status: "done", error: null }]);
  const steps = transcript(h.events).steps;
  assert.deepEqual(steps.map((step) => step.kind), ["reasoning", "steer", "text"]);
  assert.ok(!JSON.stringify(h.api_messages).includes("wrong direction"));
  assert.ok(!JSON.stringify(steps).includes("late"));
});

test("an interrupt stops the running tool, delivers the message with its result and refuses the calls that were left", async () => {
  const ran: string[] = [];
  const work = make_tool("work", async ({ ctx, args }) => {
    ran.push(String(args.step));
    return until_stopped(ctx);
  });
  const quick = make_tool("quick", async () => ({ status: "done", text: "quick result", view: null }));
  const { fake, h, done, interrupt } = begin([work, quick]);
  const query = await opened(fake);
  query.send(...tool_response("m1", [{ id: "a", name: "quick", input: { step: 1 } }, { id: "b", name: "work", input: { step: 2 } }, { id: "c", name: "work", input: { step: 3 } }]));
  assert.equal((await query.call("quick", { step: 1 }, "a")).text, "quick result");
  const running = query.call("work", { step: 2 }, "b");
  await until(() => ran.length === 1, "the tool");
  interrupt("Stop that, do this.");
  const outcome = await running;
  assert.match(outcome.text, /^\[interrupted:/);
  assert.equal(query.pushed.length, 2);
  const sent = query.pushed[1];
  assert.equal(sent?.priority, "next");
  assert.match(text_of(sent), /Completed, their results stand:\n- quick \{"step":1\}\nStopped while running, may be half done:\n- work \{"step":2\}\nNever started:\n- work \{"step":3\}/);
  assert.match(text_of(sent), /NOTE Stop that, do this\.$/);
  assert.match((await query.call("work", { step: 3 }, "c")).text, /^\[not started:/);
  assert.deepEqual(ran, ["2"]);
  query.send(lifecycle(String(sent?.uuid), "started"), ...text_response("m2", "adapted"), result());
  await done;
  assert.deepEqual(ends(h.events), [{ type: "end", status: "done", error: null }]);
  const tools = transcript(h.events).steps.flatMap((step) => (step.kind === "tool" ? [step.status] : []));
  assert.deepEqual(tools, ["done", "cancelled", "cancelled"]);
  assert.equal(h.events.filter((event) => event.type === "tool_end").length, 3);
});

test("a tool that already runs while the response still streams is stopped and named in the immediate message", async () => {
  let stopped = false;
  const work = make_tool("work", async ({ ctx }) => until_stopped(ctx).finally(() => (stopped = true)), true);
  const { fake, h, done, interrupt } = begin([work]);
  const query = await opened(fake);
  query.send(start("m1"), tool_block(0, "a", "work"), json_delta(0, '{"step":1}'), assistant("m1", [tool_use("a", "work", { step: 1 })]), tool_block(1, "b", "work"));
  const running = query.call("work", { step: 1 }, "a");
  await until(() => h.events.some((event) => event.type === "tool_start"), "the tool");
  interrupt("Change of plan.");
  await running;
  assert.equal(stopped, true);
  const sent = query.pushed[1];
  assert.equal(sent?.priority, "now");
  assert.match(text_of(sent), /was cut off[\s\S]*Stopped while running, may be half done:\n- work \{"step":1\}[\s\S]*NOTE Change of plan\./);
  query.send(stop(), aborted(), lifecycle(String(sent?.uuid), "started"), ...text_response("m2", "ok"), result());
  await done;
  assert.deepEqual(transcript(h.events).steps.map((step) => (step.kind === "tool" ? step.status : step.kind)), ["cancelled", "steer", "text"]);
});

test("Claude Code's own cancel reaches a tool that is already executing", async () => {
  let reason: unknown = null;
  const work = make_tool("work", async ({ ctx }) => until_stopped(ctx).catch((error: unknown) => {
    reason = error;
    throw error;
  }));
  const { fake, h, done } = begin([work]);
  const query = await opened(fake);
  query.send(...tool_response("m1", [{ id: "a", name: "work", input: {} }]));
  const client = await query.client();
  const cancel = new AbortController();
  const call = client.callTool({ name: "mcp__vantheax__work", arguments: {}, _meta: { "claudecode/toolUseId": "a" } }, undefined, { signal: cancel.signal });
  const failed = assert.rejects(call);
  await until(() => h.events.some((event) => event.type === "tool_start"), "the tool");
  cancel.abort(new Error("cancelled by Claude Code"));
  await failed;
  await until(() => reason !== null, "the stopped tool");
  await until(() => h.events.some((event) => event.type === "tool_end" && event.status === "cancelled"), "the cancelled row");
  query.send(delta("end_turn"), ...text_response("m2", "ok"), result());
  await done;
  assert.equal(ends(h.events)[0]?.type === "end" && ends(h.events)[0]?.status, "done");
});

test("an interrupt during a compaction waits for it and then goes out", async () => {
  const { fake, h, done, interrupt } = begin([]);
  const query = await opened(fake);
  query.send(system("status", { status: "compacting" }));
  await until(() => h.events.some((event) => event.type === "compaction"), "the compaction");
  interrupt("After that.");
  await settle();
  assert.equal(query.pushed.length, 1);
  query.send(system("compact_boundary", { compact_metadata: { trigger: "auto", pre_tokens: 9, post_tokens: 3 } }));
  const sent = await query.next_push();
  assert.equal(sent.priority, "now");
  query.send(aborted(), lifecycle(String(sent.uuid), "started"), ...text_response("m1", "ok"), result());
  await done;
  assert.equal(ends(h.events)[0]?.type === "end" && ends(h.events)[0]?.status, "done");
});

test("Stop right after an interrupt still ends the turn as stopped", async () => {
  const { fake, h, done, interrupt } = begin([]);
  const query = await opened(fake);
  query.send(start("m1"), thinking_block(0), thinking_delta(0, "x"));
  await until(() => h.events.some((event) => event.type === "reasoning"), "reasoning");
  interrupt("Change.");
  h.controller.abort();
  await done;
  assert.deepEqual(ends(h.events), [{ type: "end", status: "stopped", error: null }]);
});

test("an interrupt in the middle of the answer keeps the written part and goes on with a new response", async () => {
  const { fake, h, done, interrupt } = begin([]);
  const query = await opened(fake);
  query.send(start("m1"), text_block(0), text_delta(0, "The parser has two"));
  await until(() => h.events.some((event) => event.type === "text"), "text");
  interrupt("Look at the lexer.");
  const sent = await query.next_push();
  assert.equal(sent.priority, "now");
  query.send(text_delta(0, " problems"), assistant("m1", [{ type: "text", text: "The parser has two problems" }]), stop(), aborted(), lifecycle(String(sent.uuid), "started"), ...text_response("m2", "new answer"), result());
  await done;
  assert.deepEqual(transcript(h.events).steps.map((step) => ("text" in step ? step.text : step.kind)), ["The parser has two", "Look at the lexer.", "new answer"]);
  assert.deepEqual(ends(h.events), [{ type: "end", status: "done", error: null }]);
});

test("an interrupt stops every tool that runs at the same time", async () => {
  const stopped: string[] = [];
  const side = make_tool("side", async ({ ctx, args }) => until_stopped(ctx).finally(() => stopped.push(String(args.step))), true);
  const { fake, h, done, interrupt } = begin([side]);
  const query = await opened(fake);
  query.send(...tool_response("m1", [{ id: "a", name: "side", input: { step: 1 } }, { id: "b", name: "side", input: { step: 2 } }]));
  const running = [query.call("side", { step: 1 }, "a"), query.call("side", { step: 2 }, "b")];
  await until(() => h.events.filter((event) => event.type === "tool_start").length === 2, "both tools");
  interrupt("Change.");
  const outcomes = await Promise.all(running);
  assert.ok(outcomes.every((outcome) => outcome.text.startsWith("[interrupted:")));
  assert.deepEqual(stopped.sort(), ["1", "2"]);
  assert.equal(query.pushed.length, 2);
  query.send(lifecycle(String(query.pushed[1]?.uuid), "started"), ...text_response("m2", "ok"), result());
  await done;
  assert.deepEqual(ends(h.events), [{ type: "end", status: "done", error: null }]);
});

for (const status of ["stopped", "failed"] as const) {
  test(`an executing agent tool keeps its last output in the saved history when the turn ends ${status}`, async () => {
    const work = make_tool("work", async ({ ctx }) => {
      ctx.progress({ label: "", lines: 1, output_tail: "first step done" });
      return until_stopped(ctx);
    });
    const { fake, h, done } = begin([work]);
    const query = await opened(fake);
    query.send(...tool_response("m1", [{ id: "a", name: "work", input: {} }]));
    const running = query.call("work", {}, "a");
    await until(() => h.events.some((event) => event.type === "tool_progress"), "the first step");
    if (status === "stopped") {
      h.controller.abort();
    } else {
      query.crash(new Error("process exited"));
    }
    await done;
    assert.equal((await running).text, "The turn was stopped.");
    const error = status === "stopped" ? null : { kind: "claude_process", message: "Claude Code did not start or exited early: process exited" };
    assert.deepEqual(ends(h.events), [{ type: "end", status, error }]);
    assert.deepEqual(h.late, []);
    const replies = h.api_messages.filter((message) => message.role === "tool");
    assert.equal(replies.length, 1);
    assert.match(replies[0].content, /^\[interrupted: the run stopped[\s\S]*first step done$/);
  });
}
