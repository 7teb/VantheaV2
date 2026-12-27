import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { listed_model, type ModelCatalog, type ModelEntry } from "../shared/models.ts";
import { live_run } from "../electron/agents/live.ts";
import { agent_model_id, find_fast_model, init_agents } from "../electron/agents/runner.ts";
import { chat_agents } from "../electron/agents/store.ts";
import { plan_models } from "../electron/billing/offered.ts";
import { parse_catalog } from "../electron/model/catalog.ts";
import { read_catalog_source } from "../electron/model/catalog-source.ts";
import { continue_agent_tool, deploy_agent_tool } from "../electron/tools/agents/start.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { completed, wait_for } from "./agents-runner-harness.ts";
import { tool_context } from "./peer-flow-kit.ts";

const catalog = parse_catalog(await read_catalog_source(fileURLToPath(new URL("../config/models", import.meta.url))));

const sol = "openai/gpt-6.2-sol";

let root = "";
let serving: ModelCatalog = catalog;
const sent: ModelEntry[] = [];

const entry = (id: string): ModelEntry => {
  const found = catalog.models.find((model) => model.id === id);
  assert.ok(found, id);
  return found;
};

const deploy = async (chat_id: string, parent: ModelEntry, extra: Record<string, unknown>) => {
  register_active(chat_id, `turn-${chat_id}`, () => undefined, parent, "high");
  try {
    return await deploy_agent_tool.execute(tool_context(chat_id, "main"), { name: "Fixer", description: "fixes it", topic: "parser", prompt: "fix it", profile: "worker", fork_turns: "none", ...extra });
  } finally {
    unregister_active(chat_id, `turn-${chat_id}`);
  }
};

const settled = (chat_id: string) => wait_for(() => chat_agents(chat_id).every((agent) => agent.runs.every((run) => live_run(run.run_id) === null)));

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-agents-fast-"));
  await init_agents({
    dir: path.join(root, "agents"),
    stream: async (request) => {
      sent.push(request.model);
      return completed({ content: "done" });
    },
    resolve_tools: () => [],
    side_model: async () => "",
    review_call: async () => {
      throw new Error("unexpected review");
    },
    models: async () => serving.models,
    plan: async () => serving,
  });
});

after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

test("an OpenAI sub-agent runs on Fast only with fast true, keeps it when continued and never takes it over from the chat", async () => {
  sent.length = 0;
  const parent = listed_model({ entry: entry(sol), pro: false, tier: "fast" });
  assert.deepEqual(parent.provider_order, ["openai/fast"]);
  assert.equal((await deploy("fast-a", parent, {})).status, "done");
  await settled("fast-a");
  assert.deepEqual(sent.map((model) => model.provider_order), [entry(sol).provider_order]);
  const result = await deploy("fast-b", entry(sol), { fast: true });
  assert.match(result.text, /model openai\/gpt-6\.2-sol on Fast/);
  await settled("fast-b");
  const [agent] = chat_agents("fast-b");
  assert.equal(agent?.fast, true);
  assert.equal(chat_agents("fast-a")[0]?.fast, undefined);
  await continue_agent_tool.execute(tool_context("fast-b", "main"), { agent_id: agent?.agent_id, prompt: "go on" });
  await settled("fast-b");
  assert.deepEqual(sent.slice(1).map((model) => model.provider_order), [["openai/fast"], ["openai/fast"]]);
});

test("a chat on a fast model with an id of its own deploys its agents on the normal model", async () => {
  for (const [id, fast_id] of [["xiaomi/mimo-v2.6-pro", "xiaomi/mimo-v2.6-pro-ultraspeed"]]) {
    sent.length = 0;
    const parent = listed_model({ entry: entry(id), pro: false, tier: "fast" });
    assert.equal(parent.id, fast_id);
    assert.equal((await deploy(id, parent, {})).status, "done");
    await settled(id);
    assert.deepEqual(sent.map((model) => model.id), [id]);
    assert.equal(chat_agents(id)[0]?.model, id);
  }
  assert.equal(await agent_model_id("openai/gpt-6.1-sol:floor"), "openai/gpt-6.1-sol:floor");
});

test("fast is refused for models of other vendors and for a Flex id", async () => {
  for (const id of ["z-ai/glm-5.4", "xiaomi/mimo-v2.6-pro", "anthropic/claude-opus-5.6", "openai/gpt-6.1-sol:floor"]) {
    const result = await deploy("fast-refused", entry(sol), { model: id, effort: "medium", fast: true });
    assert.equal(result.status, "failed", id);
    assert.match(result.text, /has no Fast processing/, id);
  }
  assert.equal(chat_agents("fast-refused").length, 0);
});

test("on the ChatGPT plan fast sends the priority tier, and only when the account lists it", async () => {
  const account = (service_tiers: string[]) => [{ slug: "gpt-6.2-sol", display_name: "GPT 6.2 Sol", context_window: null, service_tiers }];
  serving = { ...catalog, ...plan_models(catalog.models, account(["priority"])) };
  const fast = await find_fast_model(sol);
  assert.deepEqual([fast?.service_tier, fast?.provider_order], ["priority", ["openai"]]);
  serving = { ...catalog, ...plan_models(catalog.models, account([])) };
  assert.equal(await find_fast_model(sol), null);
  serving = catalog;
});
