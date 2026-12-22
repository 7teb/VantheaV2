import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ModelEntry } from "../shared/models.ts";
import type { Settings } from "../shared/settings.ts";
import { set_agent_continuation, type AgentReport } from "../electron/agents/reports.ts";
import { clear_chat_agents, deploy_agent, init_agents, type DeployRequest } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { claude_runtime, set_claude_runtime, type ClaudeRuntime } from "../electron/claude/runtime.ts";
import type { RoundResult } from "../electron/model/types.ts";
import { init_settings, update_settings } from "../electron/settings/store.ts";
import type { SecretCodec } from "../electron/storage/secrets.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { claude_model, fake_runtime, settle, type FakeRuntime } from "./claude-turn-kit.ts";
import { init, result, text_response } from "./claude-frames.ts";
import { wait_for } from "./agents-runner-harness.ts";
import { review_stub } from "./review-stub.ts";

const plain_model: ModelEntry = { ...claude_model, id: "test/plain", claude_code: undefined, label: "Plain" };

const settings = { custom_instructions: "", web_search: { topic: "general" } } as Settings;

const codec: SecretCodec = { available: () => true, encrypt: (plain) => plain, decrypt: (cipher) => cipher };

const chat_id = "chat-claude-team";

const reports: AgentReport[] = [];

let root = "";
let project = "";
let release: () => void = () => undefined;
const released = new Promise<void>((resolve) => {
  release = resolve;
});
const fake: FakeRuntime = fake_runtime();
let previous_runtime: ClaudeRuntime | null = null;

const answered = (content: string): RoundResult => ({ status: "completed", content, reasoning: "", reasoning_details: [], tool_calls: [], finish_reason: "stop", usage: null });

const deploy = (prompt: string, over: Partial<DeployRequest>): DeployRequest => ({
  chat_id,
  parent_message_id: "parent-msg",
  parent_call_id: "parent-call",
  project_root: project,
  user_request: "the user's request",
  mode: "auto",
  settings,
  prompt,
  name: "Lead",
  description: "leads the matrix",
  topic: "matrix",
  scope: [],
  profile: "lead",
  without_tools: [],
  effort: "high",
  model: claude_model,
  ...over,
});

const block_texts = (content: unknown): string[] => (Array.isArray(content) ? content.flatMap((block: { type: string; text?: string }) => (block.type === "text" && block.text ? [block.text] : [])) : []);

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-claude-team-"));
  project = path.join(root, "project");
  await fs.mkdir(project);
  const dir = path.join(root, "v2");
  await fs.mkdir(dir, { recursive: true });
  await init_settings({ files: { settings: path.join(dir, "settings.json"), secrets: path.join(dir, "secrets.json"), legacy_settings: path.join(root, "settings.json") }, codec, on_change: () => undefined });
  await update_settings({ claude_billing: "claude" });
  previous_runtime = claude_runtime();
  set_claude_runtime(fake.runtime);
  await init_agents({
    dir: path.join(root, "agents"),
    stream: async (_request, callbacks) => {
      await released;
      callbacks.on_text("node 22 passes");
      return answered("node 22 passes");
    },
    resolve_tools: () => [],
    side_model: async () => "",
    review_call: review_stub().call,
    models: async () => [claude_model, plain_model],
    claude_turn: run_claude_turn,
  });
  set_agent_continuation((notice) => {
    if (notice.kind === "report") {
      reports.push(notice.report);
    }
  });
});

after(async () => {
  if (previous_runtime) {
    set_claude_runtime(previous_runtime);
  }
  await clear_chat_agents(chat_id);
  await writes_settled(path.join(root, "agents", "index.json"));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("a lead on the Claude plan keeps its Claude Code session open while its member runs and reports once after the team", async () => {
  const lead = deploy_agent(deploy("Lead the matrix.", {}));
  const opening = await fake.opened(1);
  const first = await opening.next_push();
  assert.equal(block_texts(first.message.content)[0], "Lead the matrix.");
  const member = deploy_agent(deploy("Run node 22.", { name: "M1", profile: "worker", lead_id: lead.agent.agent_id, model: plain_model, effort: "" }));
  opening.send(init("sess-lead"), ...text_response("m1", "Waiting for M1."), result());
  await settle(40);
  assert.equal(get_agent(lead.agent.agent_id)?.runs.at(-1)?.status, "running");
  assert.equal(fake.queries.length, 1);
  assert.equal(reports.length, 0);
  release();
  const next = await opening.next_push();
  assert.ok(block_texts(next.message.content).some((text) => text.includes(`(${member.agent.agent_id}) finished with status completed`)));
  opening.send(...text_response("m2", "The whole matrix passes."), result({ user_message_uuids: [next.uuid] }));
  await wait_for(() => reports.length > 0);
  await settle(20);
  assert.deepEqual(reports.map((report) => report.agent_id), [lead.agent.agent_id]);
  assert.equal(reports[0]?.status, "completed");
  assert.equal(fake.queries.length, 1);
});
