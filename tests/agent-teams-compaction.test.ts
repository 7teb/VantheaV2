import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ModelEntry } from "../shared/models.ts";
import { live_runs } from "../electron/agents/live.ts";
import { send_peer } from "../electron/agents/peers.ts";
import { set_agent_continuation } from "../electron/agents/reports.ts";
import { cancel_agent, deploy_agent, init_agents, type DeployRequest, type StartedRun } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import type { ApiMessage, ApiUserMessage, RoundResult } from "../electron/model/types.ts";
import type { Tool } from "../electron/tools/types.ts";
import type { StreamFn } from "../electron/turn/session.ts";
import { completed, settings, wait_for } from "./agents-runner-harness.ts";
import { deferred, label, peer_request, sender_of } from "./peer-flow-kit.ts";
import { review_stub } from "./review-stub.ts";
import { is_note_call } from "./turn-compaction-harness.ts";

const model: ModelEntry = {
  id: "test/model",
  label: "Test",
  provider: "p",
  provider_order: [],
  efforts: [],
  default_effort: "",
  vision: false,
  context_length: 100_000,
  max_output: 4096,
  reasoning_passback: false,
};

const read_tool: Tool = {
  spec: { name: "read_file", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["explore", "worker"],
  available: () => true,
  execute: async () => ({ status: "done", text: "const a = 1;", view: null }),
};

const chat_id = "chat-team-compaction";

const gate = deferred();

const lead_requests: ApiMessage[][] = [];

let root = "";

const blocked = (signal: AbortSignal) =>
  new Promise<RoundResult>((resolve) => {
    signal.addEventListener("abort", () => resolve(completed({ status: "cancelled", finish_reason: "" })), { once: true });
  });

const stream: StreamFn = async (request, callbacks, signal) => {
  if (is_note_call(request)) {
    return completed({ content: "TASK: lead the matrix\nNEXT: wait for the team" });
  }
  const first = request.messages.find((message) => message.role === "user");
  const prompt = typeof first?.content === "string" ? first.content : "";
  const system = request.messages[0]?.content;
  if (prompt === "tk finished") {
    return completed({ content: "node 18 passes" });
  }
  if (typeof system !== "string" || !system.includes('You are the lead agent "Matrix"')) {
    return blocked(signal);
  }
  lead_requests.push(request.messages.map((message) => ({ ...message })));
  if (!request.messages.some((message) => message.role === "tool")) {
    await gate.promise;
    return completed({ tool_calls: [{ index: 0, id: "p0", name: "read_file", arguments: "{}" }], finish_reason: "tool_calls", usage: { prompt_tokens: 75_000, completion_tokens: 20, reasoning_tokens: 0, cached_tokens: 0, cache_write_tokens: 0 } });
  }
  callbacks.on_text("Waiting for the team.");
  return completed({ content: "Waiting for the team." });
};

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-team-compaction-"));
  await fs.mkdir(path.join(root, "project"));
  await init_agents({ dir: path.join(root, "agents"), stream, resolve_tools: () => [read_tool], side_model: async () => "", review_call: review_stub().call, models: async () => [model] });
  set_agent_continuation(() => undefined);
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const deploy = (prompt: string, over: Partial<DeployRequest>): StartedRun =>
  deploy_agent({
    chat_id,
    parent_message_id: "parent-msg",
    parent_call_id: "parent-call",
    project_root: path.join(root, "project"),
    user_request: "the user's request",
    mode: "ask",
    settings,
    prompt,
    name: "Agent",
    description: "",
    topic: "matrix",
    scope: [],
    profile: "worker",
    without_tools: [],
    effort: "",
    model,
    ...over,
  });

const facts_of = (messages: ApiMessage[]): string => {
  const parts = messages.filter((message): message is ApiUserMessage => message.role === "user" && message.compaction === true);
  const facts = parts.length > 1 ? parts.at(-1) : undefined;
  return typeof facts?.content === "string" ? facts.content : "";
};

const ended = (started: StartedRun) => get_agent(started.agent.agent_id)?.runs.at(-1)?.status === "completed";

test("a lead's compaction facts carry its team roster with statuses and open questions, not other teams", async () => {
  const lead = deploy("tk lead", { name: "Matrix", profile: "lead" });
  const other = deploy("tk park", { name: "Docs", profile: "lead" });
  const asker = deploy("tk park", { name: "Node22", lead_id: lead.agent.agent_id });
  const asked = deploy("tk park", { name: "Node20", lead_id: lead.agent.agent_id });
  const finished = deploy("tk finished", { name: "Node18", lead_id: lead.agent.agent_id });
  const outsider = deploy("tk park", { name: "Writer", lead_id: other.agent.agent_id });
  await wait_for(() => ended(finished));
  const question = await send_peer(sender_of(asker), peer_request(asked.agent.agent_id, "question", "who owns ci.yml?"));
  const message_id = question.view?.kind === "peer_message" ? question.view.message_id : "";
  assert.notEqual(message_id, "");
  gate.resolve();
  await wait_for(() => lead_requests.some((messages) => facts_of(messages) !== ""));
  const facts = facts_of(lead_requests.find((messages) => facts_of(messages) !== "") ?? []);
  assert.match(facts, /Agents around you at \d\d:\d\d\. You lead a team/);
  assert.ok(facts.includes(`${label(asker)} (your team)`));
  assert.ok(facts.includes(`Open questions: to ${label(asked)} about src/parser/tokens.ts since`));
  assert.ok(facts.includes(message_id));
  assert.ok(facts.includes(`${label(asked)} (your team)`));
  assert.ok(facts.includes(`${label(finished)} (your team), topic matrix, completed at`));
  assert.ok(facts.includes(label(other)));
  assert.equal(facts.includes(label(outsider)), false);
  for (const started of [lead, other]) {
    const agent = get_agent(started.agent.agent_id);
    if (agent) {
      cancel_agent(agent);
    }
  }
  await wait_for(() => live_runs().length === 0);
});
