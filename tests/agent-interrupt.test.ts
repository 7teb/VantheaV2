import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { ApiMessage } from "../electron/model/types.ts";
import { live_run } from "../electron/agents/live.ts";
import { deploy, finished, hang, routes, send, start_interrupt_kit, steps_of, stop_interrupt_kit, tool, tools, until_stopped, wait_for } from "./interrupt-kit.ts";

before(async () => {
  await start_interrupt_kit();
});

after(stop_interrupt_kit);

let ran: string[] = [];

beforeEach(() => {
  ran = [];
  tools.splice(0);
  tools.push(
    tool("quick", async () => ({ status: "done", text: "quick result", view: null })),
    tool("work", async (ctx, args) => {
      ran.push(String(args.step));
      ctx.progress({ label: "", lines: 1, output_tail: "half of the output" });
      return until_stopped(ctx);
    }),
  );
});

const messages = (body: string | undefined): ApiMessage[] => JSON.parse(body ?? "[]") as ApiMessage[];

const last_texts = (body: string | undefined, count: number) => messages(body).slice(-count).map((message) => String(message.content));

const results = (body: string | undefined) => messages(body).flatMap((message) => (message.role === "tool" ? [String(message.content)] : []));

for (const route of routes) {
  test(`${route.name}: an interrupt cuts the reasoning and the agent goes on with the message`, async () => {
    const { run, server } = deploy(`think ${route.name}`, route.model, [[...route.thinking("wrong direction"), hang], route.answer("followed the new plan")]);
    await wait_for(() => steps_of(run).some((step) => step.kind === "reasoning"), "reasoning");
    const sent = await send(run, "Use the other file.", true);
    assert.equal(sent.status, "done", sent.text);
    await wait_for(() => server.bodies.length === 2, "the next request");
    assert.equal(server.signals[0]?.aborted, true);
    const [cut, message] = last_texts(server.bodies[1], 2);
    assert.match(cut ?? "", /was cut off/);
    assert.match(message ?? "", /Use the other file\.$/);
    assert.doesNotMatch(server.bodies[1] ?? "", /wrong direction|"half"/);
    assert.ok(!messages(server.bodies[1]).some((message) => message.role === "assistant"));
    assert.ok(!steps_of(run).some((step) => step.kind === "tool" && step.status === "drafting"));
    const ended = await finished(run);
    assert.equal(ended?.status, "completed");
    assert.match(ended?.report ?? "", /followed the new plan/);
  });

  test(`${route.name}: an interrupt stops the running tool and names what completed, stopped and never started`, async () => {
    const calls = [
      { id: "a", name: "quick", args: { step: 1 } },
      { id: "b", name: "work", args: { step: 2 } },
      { id: "c", name: "work", args: { step: 3 } },
    ];
    const { run, server } = deploy(`tools ${route.name}`, route.model, [route.calls(calls), route.answer("adapted")]);
    await wait_for(() => ran.length === 1, "the running tool");
    await send(run, "Stop that, do this.", true);
    const ended = await finished(run);
    assert.equal(ended?.status, "completed");
    assert.match(ended?.report ?? "", /adapted/);
    assert.deepEqual(ran, ["2"]);
    const [done, stopped, never] = results(server.bodies[1]);
    assert.equal(done, "quick result");
    assert.match(stopped ?? "", /^\[interrupted:[\s\S]*half of the output$/);
    assert.match(never ?? "", /^\[not started:/);
    const [cut, message] = last_texts(server.bodies[1], 2);
    assert.match(cut ?? "", /Completed, their results stand:\n- quick \{"step":1\}\nStopped while running, may be half done:\n- work \{"step":2\}\nNever started:\n- work \{"step":3\}/);
    assert.doesNotMatch(cut ?? "", /was cut off/);
    assert.match(message ?? "", /Stop that, do this\.$/);
  });

  test(`${route.name}: an interrupt in the middle of the answer keeps the written part and the report is the new answer`, async () => {
    const { run, server } = deploy(`write ${route.name}`, route.model, [[...route.writing("The parser has two"), hang], route.answer("new answer")]);
    await wait_for(() => steps_of(run).some((step) => step.kind === "text"), "text");
    await send(run, "Look at the lexer.", true);
    const ended = await finished(run);
    assert.equal(ended?.status, "completed");
    assert.equal(ended?.report.trim(), "new answer");
    assert.deepEqual(messages(server.bodies[1]).slice(2).filter((message) => message.role === "assistant").map((message) => message.content), ["The parser has two"]);
    assert.match(last_texts(server.bodies[1], 2)[0] ?? "", /was cut off/);
  });

  test(`${route.name}: an interrupt stops every tool that runs at the same time and the queued one stays unstarted`, async () => {
    const stopped: string[] = [];
    tools.push(
      tool("side", async (ctx, args) => {
        ran.push(String(args.step));
        return until_stopped(ctx).finally(() => stopped.push(String(args.step)));
      }, true),
    );
    const calls = [
      { id: "a", name: "side", args: { step: 1 } },
      { id: "b", name: "side", args: { step: 2 } },
      { id: "c", name: "work", args: { step: 3 } },
    ];
    const { run, server } = deploy(`parallel ${route.name}`, route.model, [route.calls(calls), route.answer("ok")]);
    await wait_for(() => ran.length === 2, "both tools");
    await send(run, "Change.", true);
    assert.equal((await finished(run))?.status, "completed");
    assert.deepEqual(stopped.sort(), ["1", "2"]);
    assert.deepEqual(ran.sort(), ["1", "2"]);
    assert.deepEqual(results(server.bodies[1]).map((text) => text.slice(0, 12)), ["[interrupted", "[interrupted", "[not started"]);
  });
}

const [router] = routes;
assert.ok(router);

test("without interrupt the running tool finishes and the message arrives after it", async () => {
  let release: () => void = () => undefined;
  let signal: AbortSignal | null = null;
  tools.push(
    tool("held", (ctx) => {
      signal = ctx.signal;
      return new Promise((resolve) => {
        release = () => resolve({ status: "done", text: "held result", view: null });
      });
    }),
  );
  const { run, server } = deploy("no interrupt", router.model, [router.calls([{ id: "a", name: "held", args: {} }]), router.answer("ok")]);
  await wait_for(() => signal !== null, "the held tool");
  assert.match((await send(run, "By the way.")).text, /next round/);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((signal as AbortSignal | null)?.aborted, false);
  assert.equal(server.bodies.length, 1);
  release();
  await finished(run);
  assert.deepEqual(results(server.bodies[1]), ["held result"]);
  assert.match(last_texts(server.bodies[1], 1)[0] ?? "", /By the way\.$/);
  assert.doesNotMatch(server.bodies[1] ?? "", /You were interrupted/);
});

test("a call that still waits for its approval counts as never started", async () => {
  tools.push(
    tool("gated", async (ctx) => {
      await ctx.approve({ kind: "command", command: "x", cwd: ".", background: false, shell: "powershell", review: null, grant_prefix: null } as never);
      ran.push("gated");
      return { status: "done", text: "ran", view: null };
    }),
  );
  const { run, server } = deploy("approval", router.model, [router.calls([{ id: "a", name: "gated", args: {} }]), router.answer("ok")], { mode: "ask" });
  await wait_for(() => steps_of(run).some((step) => step.kind === "tool" && step.status === "awaiting_approval"), "the approval");
  await send(run, "Leave it.", true);
  assert.equal((await finished(run))?.status, "completed");
  assert.deepEqual(ran, []);
  assert.match(results(server.bodies[1])[0] ?? "", /^\[not started:/);
});

test("a tool that finishes in spite of the interrupt keeps its real result", async () => {
  tools.push(
    tool("stubborn", async (ctx) => {
      ran.push("stubborn");
      await until_stopped(ctx).catch(() => undefined);
      return { status: "done", text: "written", view: null };
    }),
  );
  const { run, server } = deploy("stubborn", router.model, [router.calls([{ id: "a", name: "stubborn", args: {} }]), router.answer("ok")]);
  await wait_for(() => ran.length === 1, "the tool");
  await send(run, "Next.", true);
  await finished(run);
  assert.deepEqual(results(server.bodies[1]), ["written"]);
  assert.match(last_texts(server.bodies[1], 2)[0] ?? "", /Completed, their results stand:\n- stubborn/);
});

test("interrupting a lead leaves its team running, and a second interrupt works as well", async () => {
  const lead = deploy("lead", router.model, [[...router.thinking("one"), hang], [...router.thinking("two"), hang], router.answer("lead done")], { profile: "lead", name: "Lead" });
  const member = deploy("member", router.model, [[...router.thinking("member work"), hang], router.answer("member done")], { chat_id: lead.run.agent.chat_id, lead_id: lead.run.agent.agent_id, name: "Member" });
  await wait_for(() => steps_of(lead.run).length > 0 && steps_of(member.run).length > 0, "both agents");
  await send(lead.run, "First change.", true);
  await wait_for(() => lead.server.bodies.length === 2 && steps_of(lead.run).filter((step) => step.kind === "reasoning").length === 2, "the second response");
  assert.match(last_texts(lead.server.bodies[1], 2)[0] ?? "", /Your team was not interrupted/);
  await send(lead.run, "Second change.", true);
  await wait_for(() => lead.server.bodies.length === 3, "the third request");
  assert.match(last_texts(lead.server.bodies[2], 1)[0] ?? "", /Second change\.$/);
  assert.match(lead.server.bodies[2] ?? "", /First change\./);
  assert.equal(member.server.signals[0]?.aborted, false);
  assert.equal(live_run(member.run.run.run_id)?.transcript.status, "streaming");
});

test("message_agent keeps its rules: a member is out of reach for the main agent and interrupt must be a boolean", async () => {
  const lead = deploy("lead rules", router.model, [[...router.thinking("x"), hang]], { profile: "lead", name: "Lead" });
  const member = deploy("member rules", router.model, [[...router.thinking("x"), hang]], { chat_id: lead.run.agent.chat_id, lead_id: lead.run.agent.agent_id, name: "Member" });
  await wait_for(() => steps_of(member.run).length > 0, "the member");
  const refused = await send(member.run, "Stop.", true);
  assert.equal(refused.status, "failed");
  assert.equal(member.server.signals[0]?.aborted, false);
  await assert.rejects(async () => send(member.run, "Stop.", "yes" as never), /interrupt must be a boolean/);
});

test("two interrupts right after each other both reach the agent", async () => {
  const { run, server } = deploy("twice", router.model, [[...router.thinking("x"), hang], router.answer("ok")]);
  await wait_for(() => steps_of(run).length > 0, "reasoning");
  await Promise.all([send(run, "First.", true), send(run, "Second.", true)]);
  assert.equal((await finished(run))?.status, "completed");
  assert.deepEqual(last_texts(server.bodies.at(-1), 2).map((text) => text.split("\n").at(-1)), ["First.", "Second."]);
});
