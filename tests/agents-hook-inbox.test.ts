import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { send_peer } from "../electron/agents/peers.ts";
import { message_agent_as_user } from "../electron/agents/runner.ts";
import { load_context } from "../electron/agents/store.ts";
import { claude_runtime, set_claude_runtime } from "../electron/claude/runtime.ts";
import { update_settings } from "../electron/settings/store.ts";
import { shell_spawners } from "../electron/shell/process.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { init, result, text_response } from "./claude-frames.ts";
import { claude_model, fake_runtime, until } from "./claude-turn-kit.ts";
import { hook, start_settings } from "./hooks-kit.ts";
import { deploy, hang, routes, start_interrupt_kit, stop_interrupt_kit } from "./interrupt-kit.ts";
import { deferred, peer_request, sender_of, stop_all, view_of } from "./peer-flow-kit.ts";

let root = "";

before(async () => {
  root = await start_interrupt_kit({ claude_turn: run_claude_turn });
  await start_settings(root);
  await update_settings({ claude_billing: "claude", hooks: { global: [hook({ event: "SubagentStop" })], projects: {} } });
});

after(async () => {
  await writes_settled(path.join(root, "agents", "index.json"));
  await stop_interrupt_kit();
});

const hold_stop = (t: TestContext) => {
  const waiting = deferred();
  const first = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
  const active: boolean[] = [];
  t.mock.method(shell_spawners, "powershell", (...args: string[]) => {
    active.push(JSON.parse(args[2]).stop_hook_active);
    if (active.length === 1) {
      waiting.resolve();
      return first;
    }
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("close", 0, null));
    return child;
  });
  return { waiting: waiting.promise, first, active };
};

const [route] = routes;

test("a worker reads queued peer and user messages together when SubagentStop allows completion", async (t) => {
  const gate = hold_stop(t);
  const peer = deploy("send findings", route.model, [[hang]], { name: "Peer" });
  t.after(() => stop_all(peer.run));
  await until(() => peer.server.bodies.length === 1);
  const { run, server } = deploy("review parser", route.model, [route.answer("First report."), route.answer("Follow-up.")], { chat_id: peer.run.agent.chat_id });
  const worker = sender_of(run);
  await gate.waiting;
  const sender = sender_of(peer.run);
  const sent = await send_peer(sender, peer_request(worker.agent.agent_id, "info", "The lexer moved."));
  assert.equal(view_of(sent).outcome, "queued");
  assert.equal(message_agent_as_user(worker.agent, worker.run.run_id, "Read lexer.ts.", "s1"), true);
  gate.first.emit("close", 0, null);
  await worker.live.done;
  assert.equal(server.bodies.length, 2);
  assert.match(server.bodies[1], /Read lexer\.ts\.[\s\S]*The lexer moved\./);
  assert.deepEqual(sender.live.inbox, []);
  assert.deepEqual(gate.active, [false, false]);
  assert.equal(worker.run.status, "completed");
  assert.match(worker.run.report, /^First report\.[\s\S]*Follow-up\.$/);
  assert.deepEqual(worker.live.transcript.steps.flatMap((step) => step.kind === "steer" ? [step.steer_id] : []), ["s1"]);
});

test("a lead keeps its first report when SubagentStop requests work alongside a new instruction", async (t) => {
  const gate = hold_stop(t);
  const { run, server } = deploy("review as lead", route.model, [route.answer("Original."), route.answer("Updated.")], { profile: "lead" });
  const lead = sender_of(run);
  await gate.waiting;
  assert.equal(message_agent_as_user(lead.agent, lead.run.run_id, "Inspect exports.", "s2"), true);
  gate.first.stderr.emit("data", "Include tests.");
  gate.first.emit("close", 2, null);
  await lead.live.done;
  assert.equal(server.bodies.length, 2);
  assert.match(server.bodies[1], /Include tests\.[\s\S]*Inspect exports\./);
  assert.deepEqual(gate.active, [false, true]);
  assert.equal(lead.run.status, "completed");
  assert.match(lead.run.report, /^Original\.[\s\S]*Updated\./);
});

test("a Claude worker reads a direct message exactly once after SubagentStop", async (t) => {
  const previous = claude_runtime();
  t.after(() => set_claude_runtime(previous));
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const gate = hold_stop(t);
  const { run } = deploy("review via plan", claude_model, []);
  const worker = sender_of(run);
  const query = await fake.opened();
  await query.next_push();
  query.send(init(), ...text_response("m1", "Initial."), result());
  await gate.waiting;
  assert.equal(message_agent_as_user(worker.agent, worker.run.run_id, "Check comments.", "s3"), true);
  gate.first.emit("close", 0, null);
  await until(() => query.closed || query.pushed.length > 1);
  assert.equal(query.pushed.length, 2);
  const next = query.pushed[1];
  assert.equal(next.isSynthetic, undefined);
  assert.match(JSON.stringify(next.message.content), /Check comments\./);
  query.send(...text_response("m2", "Checked."), result({ user_message_uuids: [next.uuid] }));
  await worker.live.done;
  assert.deepEqual(gate.active, [false, false]);
  assert.equal(worker.run.status, "completed");
  assert.match(worker.run.report, /^Initial\.[\s\S]*Checked\.$/);
  const saved = await load_context(worker.agent);
  assert.equal(saved.filter((message) => message.role === "user" && message.steer).length, 1);
});
