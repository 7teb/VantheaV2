import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse_index, public_summary, stored_index } from "../electron/agents/records.ts";
import { begin_run, clear_interrupt_notices, get_agent, init_agent_store, interrupt_notices } from "../electron/agents/store.ts";
import { writes_settled } from "../electron/storage/json-file.ts";

const now = "2026-12-03T10:00:00.000Z";

const run = (run_id: string, status: string) => ({
  run_id,
  prompt: `task of ${run_id}`,
  status,
  started_at: "2026-12-03T09:00:00.000Z",
  ended_at: status === "running" ? null : "2026-12-03T09:30:00.000Z",
  report: "",
  parent_message_id: "msg-1",
  parent_call_id: "c1_0",
});

const record = (agent_id: string, over: Record<string, unknown> = {}) => ({
  agent_id,
  chat_id: "chat-records",
  name: agent_id,
  description: "",
  topic: "matrix",
  model: "test/model",
  effort: "",
  profile: "worker",
  without_tools: [],
  project_root: "D:/project",
  created_at: "2026-12-03T09:00:00.000Z",
  updated_at: "2026-12-03T09:30:00.000Z",
  runs: [run(`run_${agent_id}`, "completed")],
  scope: [],
  held: [],
  ...over,
});

const parsed = (agents: Record<string, unknown>[]) => parse_index({ version: 1, agents }, now).records;

test("a lead and its member round-trip through the stored index with profile lead and the lead link", () => {
  const first = parsed([record("agent_lead", { profile: "lead" }), record("agent_member", { lead_id: "agent_lead" })]);
  const again = parse_index(JSON.parse(JSON.stringify(stored_index(first))), now).records;
  for (const records of [first, again]) {
    const lead = records.find((entry) => entry.agent_id === "agent_lead");
    const member = records.find((entry) => entry.agent_id === "agent_member");
    assert.equal(lead?.profile, "lead");
    assert.equal(member?.lead_id, "agent_lead");
    assert.equal(member ? public_summary(member).lead_id : null, "agent_lead");
    assert.equal(lead ? "lead_id" in public_summary(lead) : true, false);
  }
});

test("a stored record without a lead link parses to the same summary as before, without the key", () => {
  const [legacy] = parsed([record("agent_old")]);
  assert.ok(legacy);
  assert.deepEqual(public_summary(legacy), {
    agent_id: "agent_old",
    chat_id: "chat-records",
    name: "agent_old",
    description: "",
    topic: "matrix",
    model: "test/model",
    effort: "",
    profile: "worker",
    without_tools: [],
    runs: [{ run_id: "run_agent_old", prompt: "task of run_agent_old", status: "completed", started_at: "2026-12-03T09:00:00.000Z", ended_at: "2026-12-03T09:30:00.000Z", report: "", open_questions: 0 }],
  });
  assert.equal("interrupt_notice" in legacy, false);
});

test("a lead never loads as a member, and a self link or an unsafe link is dropped", () => {
  const records = parsed([
    record("agent_lead_a", { profile: "lead" }),
    record("agent_lead_b", { profile: "lead", lead_id: "agent_lead_a" }),
    record("agent_self", { lead_id: "agent_self" }),
    record("agent_unsafe", { lead_id: "../agent_lead_a" }),
    record("agent_number", { lead_id: 7 }),
  ]);
  for (const id of ["agent_lead_b", "agent_self", "agent_unsafe", "agent_number"]) {
    const entry = records.find((item) => item.agent_id === id);
    assert.ok(entry, id);
    assert.equal("lead_id" in entry, false, id);
  }
  assert.equal(records.find((item) => item.agent_id === "agent_lead_b")?.profile, "lead");
});

test("a run still marked running loads as interrupted with a notice flag that stays until the lead notice is cleared or the agent runs again", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vx-team-records-"));
  try {
    const index = path.join(dir, "index.json");
    await fs.writeFile(
      index,
      JSON.stringify({
        version: 1,
        agents: [
          record("agent_crashed", { profile: "lead", runs: [run("run_crashed", "running")] }),
          record("agent_crashed_member", { lead_id: "agent_crashed", runs: [run("run_crashed_member", "running")] }),
          record("agent_crashed_direct", { runs: [run("run_crashed_direct", "running")] }),
          record("agent_done"),
        ],
      }),
    );
    await init_agent_store(dir);
    const crashed = get_agent("agent_crashed");
    assert.equal(crashed?.runs.at(-1)?.status, "interrupted");
    assert.equal(crashed?.interrupt_notice, true);
    assert.equal(get_agent("agent_done")?.interrupt_notice, undefined);
    const flagged = () => interrupt_notices().map((entry) => entry.agent_id).toSorted();
    assert.deepEqual(flagged(), ["agent_crashed", "agent_crashed_direct", "agent_crashed_member"]);
    assert.deepEqual(flagged(), ["agent_crashed", "agent_crashed_direct", "agent_crashed_member"]);
    clear_interrupt_notices(["agent_crashed"]);
    assert.deepEqual(flagged(), ["agent_crashed_direct"]);
    const direct = get_agent("agent_crashed_direct");
    assert.ok(direct);
    begin_run(direct, "next task", "msg-2");
    assert.deepEqual(flagged(), []);
    await writes_settled(index);
    const stored = JSON.parse(await fs.readFile(index, "utf8")) as { agents: Record<string, unknown>[] };
    assert.equal(stored.agents.some((entry) => "interrupt_notice" in entry), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("a stale interruption flag on a cancelled lead is ignored during recovery", () => {
  const [lead] = parsed([record("agent_cancelled", { profile: "lead", runs: [run("run_cancelled", "cancelled")], interrupt_notice: true })]);
  assert.equal(lead.runs.at(-1)?.status, "cancelled");
  assert.equal(lead.interrupt_notice, undefined);
});
