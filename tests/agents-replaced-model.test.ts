import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { continue_agent, deploy_agent, init_agents } from "../electron/agents/runner.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { successor_id, type ModelEntry } from "../shared/models.ts";
import { completed, model, request, reviewer, root, scripts, start_runner, stop_runner } from "./agents-runner-harness.ts";
import { sender_of } from "./peer-flow-kit.ts";

before(start_runner);

after(async () => {
  await writes_settled(path.join(root, "agents", "index.json"));
  await stop_runner();
});

const retired: ModelEntry = { ...model, id: "test/retired", efforts: ["low", "turbo"], default_effort: "low" };

const successor: ModelEntry = { ...model, id: "test/successor", label: "Successor", replaces: ["test/retired"], efforts: ["low", "high"], default_effort: "high" };

const flex_successor: ModelEntry = { ...successor, tiers: { flex: { provider_order: ["test/flex"] } } };

test("an agent on a model that left the catalog continues on its successor with its history, but without the old model's reasoning", async () => {
  const used: { id: string; messages: ApiMessage[] }[] = [];
  let models = [retired];
  await init_agents({
    dir: path.join(root, "agents"),
    stream: async (sent, _callbacks, signal) => {
      used.push({ id: sent.model.id, messages: structuredClone(sent.messages) });
      return (await scripts.get("old work")?.(sent.messages, signal)) ?? completed({});
    },
    resolve_tools: () => [],
    side_model: async () => "",
    review_call: reviewer.call,
    models: async () => models,
  });
  scripts.set("old work", async () => completed({ content: "answer", reasoning: "private thoughts" }));
  const first = sender_of(deploy_agent(request("old work", { model: retired, effort: "turbo" })));
  await first.live.done;
  models = [model, successor];
  const next = sender_of(await continue_agent(first.agent, request("more work")));
  await next.live.done;
  assert.equal(next.run.status, "completed");
  assert.deepEqual(used.map((entry) => entry.id), ["test/retired", "test/successor"]);
  assert.deepEqual([next.agent.model, next.agent.effort], ["test/successor", "high"]);
  const sent = used[1]?.messages ?? [];
  assert.ok(sent.some((message) => message.role === "assistant" && message.content === "answer"));
  assert.equal(sent.some((message) => message.role === "assistant" && (message.reasoning || message.reasoning_details)), false);
  models = [model];
  await assert.rejects(continue_agent(next.agent, request("no successor")), /Unknown model test\/successor/);
});

test("a retired Flex id keeps Flex only when the successor offers it", () => {
  assert.equal(successor_id([successor], "test/retired:floor"), "test/successor");
  assert.equal(successor_id([flex_successor], "test/retired:floor"), "test/successor:floor");
  assert.equal(successor_id([flex_successor], "test/retired"), "test/successor");
  assert.equal(successor_id([successor], "test/other"), null);
});
