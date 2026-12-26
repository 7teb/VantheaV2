import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { take_agent_notes } from "../electron/agents/reports.ts";
import { deploy_agent } from "../electron/agents/runner.ts";
import { message_main_agent_tool } from "../electron/tools/agents/message-main.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import type { TurnNote } from "../electron/turn/session.ts";
import type { Tool } from "../electron/tools/types.ts";
import { completed, model, reports, request, scripts, start_runner, stop_runner, tools, updates, wait_for } from "./agents-runner-harness.ts";

before(start_runner);

after(stop_runner);

const probe: Tool = {
  spec: { name: "probe", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async () => ({ status: "done", text: "probed", view: null }),
};

const probes = (count: number, first = 0) => Array.from({ length: count }, (_, index) => ({ index: first + index, id: `q${first + index}`, name: "probe", arguments: "{}" }));

const updates_of = (count: number) => Array.from({ length: count }, (_, index) => ({ index, id: `p${index}`, name: "message_main_agent", arguments: JSON.stringify({ text: `finding ${index}` }) }));

test("message_main_agent has no per-run limit: twelve updates in one round all reach an active main turn", async () => {
  tools.push(message_main_agent_tool);
  register_active("chat-chatty", "main-chatty", () => undefined, model, "high");
  let round = 0;
  let taken: TurnNote[] = [];
  let results: string[] = [];
  scripts.set("chatty", async (messages) => {
    round += 1;
    if (round === 1) {
      return completed({ tool_calls: updates_of(12), finish_reason: "tool_calls" });
    }
    taken = take_agent_notes("chat-chatty");
    unregister_active("chat-chatty", "main-chatty");
    results = messages.flatMap((message) => (message.role === "tool" ? [message.content] : []));
    return completed({ content: "final report" });
  });
  const started = deploy_agent(request("chatty", { chat_id: "chat-chatty" }));
  await wait_for(() => reports.some((report) => report.run_id === started.run.run_id));
  assert.equal(updates.some((entry) => entry.run_id === started.run.run_id), false);
  assert.equal(taken.length, 12);
  assert.ok(taken.every((note) => note.kind === "notice" && note.notice === "agent_update"));
  assert.equal(taken[0]?.text, `Reviewer (${started.agent.agent_id}) sent an update while still running.\n\nUPDATE:\nfinding 0`);
  assert.equal(taken[11]?.text, `Reviewer (${started.agent.agent_id}) sent an update while still running.\n\nUPDATE:\nfinding 11`);
  assert.equal(results.length, 12);
  assert.ok(results.every((text) => text.startsWith("Sent to the main agent.")));
  tools.pop();
});

test("an agent that works through 250 tool calls without an update gets no note from the app", async () => {
  tools.push(probe, message_main_agent_tool);
  let round = 0;
  let notes: string[] = [];
  scripts.set("silent worker", async (messages) => {
    round += 1;
    const working = messages.slice(messages.findIndex((message) => message.role === "assistant"));
    notes = round === 1 ? [] : working.flatMap((message) => (message.role === "user" ? [String(message.content)] : []));
    return round <= 25 ? completed({ tool_calls: probes(10, round * 100), finish_reason: "tool_calls" }) : completed({ content: "done" });
  });
  const started = deploy_agent(request("silent worker", { chat_id: "chat-silent-worker" }));
  await wait_for(() => reports.some((report) => report.run_id === started.run.run_id));
  assert.equal(round, 26);
  assert.deepEqual(notes, []);
  tools.splice(-2, 2);
});
