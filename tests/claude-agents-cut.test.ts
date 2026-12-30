import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { Settings } from "../shared/settings.ts";
import { set_agent_continuation, type AgentReport } from "../electron/agents/reports.ts";
import { cancel_agent, continue_agent, deploy_agent, init_agents, type DeployRequest, type RunContext } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { claude_runtime, set_claude_runtime, type ClaudeRuntime } from "../electron/claude/runtime.ts";
import { init_settings, update_settings } from "../electron/settings/store.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { claude_model, fake_runtime, type FakeRuntime } from "./claude-turn-kit.ts";
import { assistant, block_stop, delta, init, result, start, stop, text_block, text_delta, text_response, thinking_block, thinking_delta } from "./claude-frames.ts";
import { review_stub } from "./review-stub.ts";

const chat_id = "chat-claude-agents-cut";

const reports: AgentReport[] = [];

let root = "";
let project = "";
let fake: FakeRuntime = fake_runtime();
let previous_runtime: ClaudeRuntime | null = null;

const context = (prompt: string): RunContext => ({
  chat_id,
  parent_message_id: "parent-msg",
  parent_call_id: "parent-call",
  project_root: project,
  user_request: "the user's request",
  mode: "auto",
  settings: { custom_instructions: "", web_search: { topic: "general" } } as Settings,
  prompt,
});

const deploy = (prompt: string): DeployRequest => ({ ...context(prompt), name: "Researcher", description: "looks things up", topic: "", scope: [], profile: "explore", without_tools: [], effort: "high", model: claude_model });

const report_of = async (run_id: string): Promise<AgentReport> => {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const report = reports.find((entry) => entry.run_id === run_id);
    if (report) {
      return report;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for the report of ${run_id}`);
};

const sent_texts = (content: unknown): string[] => (Array.isArray(content) ? content.flatMap((block: { type: string; text?: string }) => (block.type === "text" && block.text ? [block.text] : [])) : []);

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-claude-agents-cut-"));
  project = path.join(root, "project");
  const dir = path.join(root, "v2");
  await fs.mkdir(project);
  await fs.mkdir(dir);
  await init_settings({
    files: { settings: path.join(dir, "settings.json"), secrets: path.join(dir, "secrets.json"), legacy_settings: path.join(root, "settings.json") },
    codec: { available: () => true, encrypt: (plain) => plain, decrypt: (cipher) => cipher },
    on_change: () => undefined,
  });
  await update_settings({ claude_billing: "claude" });
  previous_runtime = claude_runtime();
  await init_agents({
    dir: path.join(root, "agents"),
    stream: async () => {
      throw new Error("the agent must run through Claude Code");
    },
    resolve_tools: () => [],
    side_model: async () => "",
    review_call: review_stub().call,
    models: async () => [claude_model],
    claude_turn: run_claude_turn,
  });
  set_agent_continuation((notice) => {
    if (notice.kind === "report") {
      reports.push(notice.report);
    }
  });
});

beforeEach(() => {
  fake = fake_runtime();
  set_claude_runtime(fake.runtime);
});

after(async () => {
  if (previous_runtime) {
    set_claude_runtime(previous_runtime);
  }
  await writes_settled(path.join(root, "agents", "index.json"));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("the report of a sub-agent holds both halves of an answer that broke off", async () => {
  const { agent, run } = deploy_agent(deploy("Investigate the parser."));
  const query = await fake.opened();
  await query.next_push();
  query.send(
    init("sess-agent"),
    start("m1"),
    text_block(0),
    text_delta(0, "The parser drops trail"),
    assistant("m1", [{ type: "text", text: "The parser drops trail" }], { aborted: true }),
    stop(),
    start("m2"),
    thinking_block(0),
    thinking_delta(0, "going on"),
    assistant("m2", [{ type: "thinking", thinking: "going on" }], { uuid: "u-m2-thought" }),
    block_stop(0),
    text_block(1),
    text_delta(1, "ing commas."),
    assistant("m2", [{ type: "text", text: "ing commas." }], { uuid: "u-m2-text" }),
    block_stop(1),
    delta("end_turn"),
    stop(),
    result(),
  );
  assert.equal((await report_of(run.run_id)).status, "completed");
  assert.equal(get_agent(agent.agent_id)?.runs.at(-1)?.report, "The parser drops trailing commas.");
});

test("the report of a sub-agent holds only the new answer after a restart", async () => {
  const { agent, run } = deploy_agent(deploy("Investigate the lexer."));
  const query = await fake.opened();
  await query.next_push();
  query.send(init("sess-agent-2"), start("m1"), text_block(0), text_delta(0, "The lexer is"), stop(), ...text_response("m2", "The lexer is fine."), result());
  await report_of(run.run_id);
  assert.equal(get_agent(agent.agent_id)?.runs.at(-1)?.report, "The lexer is fine.");
});

test("a continued sub-agent that is stopped before Claude Code starts keeps its session and its task", async () => {
  const first = deploy_agent(deploy("Map the modules."));
  const opening = await fake.opened(1);
  await opening.next_push();
  opening.send(init("sess-kept"), ...text_response("m1", "Three modules."), result());
  await report_of(first.run.run_id);
  const agent = get_agent(first.agent.agent_id);
  assert.ok(agent);
  await continue_agent(agent, context("Describe the first one."));
  await (await fake.opened(2)).next_push();
  cancel_agent(agent);
  for (let attempt = 0; attempt < 400 && !get_agent(agent.agent_id)?.claude_session?.unread; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const third = await continue_agent(agent, context("Now go on."));
  const resumed = await fake.opened(3);
  assert.equal(resumed.options.resume, "sess-kept");
  const sent = sent_texts((await resumed.next_push()).message.content);
  assert.deepEqual(sent.filter((text) => text === "Describe the first one." || text === "Now go on."), ["Describe the first one.", "Now go on."]);
  assert.deepEqual(fake.deleted, []);
  resumed.send(init("sess-kept"), ...text_response("m2", "It parses."), result());
  await report_of(third.run.run_id);
  assert.deepEqual(get_agent(agent.agent_id)?.claude_session, { session_id: "sess-kept", cwd: project, through_message_id: third.run.run_id });
});

test("the report of a sub-agent keeps the kept half when only the finished continuation is replaced", async () => {
  const { agent, run } = deploy_agent(deploy("Investigate the printer."));
  const query = await fake.opened();
  await query.next_push();
  query.send(
    init("sess-agent-3"),
    start("m1"),
    text_block(0),
    text_delta(0, "The printer drops trail"),
    assistant("m1", [{ type: "text", text: "The printer drops trail" }], { aborted: true }),
    ...text_response("m2", "ing commas. Old end."),
    start("m3"),
    text_block(0),
    text_delta(0, "ing spaces."),
    assistant("m3", [{ type: "text", text: "ing spaces." }], { uuid: "u-m3", supersedes: ["u-m2-1"] }),
    block_stop(0),
    delta("end_turn"),
    stop(),
    result(),
  );
  await report_of(run.run_id);
  assert.equal(get_agent(agent.agent_id)?.runs.at(-1)?.report, "The printer drops trailing spaces.");
});
