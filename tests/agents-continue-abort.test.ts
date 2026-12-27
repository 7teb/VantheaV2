import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { live_runs } from "../electron/agents/live.ts";
import { deploy_agent } from "../electron/agents/runner.ts";
import { load_context } from "../electron/agents/store.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { continue_agent_tool } from "../electron/tools/agents/start.ts";
import { abort_turn, register_active, unregister_active } from "../electron/turn/active.ts";
import { completed, model, request, root, scripts, start_runner, stop_runner } from "./agents-runner-harness.ts";
import { deferred, sender_of, tool_context } from "./peer-flow-kit.ts";

before(start_runner);

after(async () => {
  await Promise.all(live_runs().map((live) => live.done));
  await writes_settled(path.join(root, "agents", "index.json"));
  await stop_runner();
});

test("stopping the parent during the saved context read prevents continuation and releases the agent", async (t) => {
  const chat_id = "parent-stopped";
  scripts.set("initial", async () => completed({ content: "first answer" }));
  const { agent, live } = sender_of(deploy_agent(request("initial", { chat_id })));
  await live.done;
  const reading = deferred();
  const release = deferred();
  const read = fs.readFile;
  const file = path.join(root, "agents", agent.agent_id, "context.json");
  t.mock.method(fs, "readFile", async (source: Parameters<typeof fs.readFile>[0], ...args: unknown[]) => {
    if (source === file) {
      reading.resolve();
      await release.promise;
    }
    return Reflect.apply(read, fs, [source, ...args]);
  });
  const parent = register_active(chat_id, `turn-${chat_id}`, () => undefined, model, "");
  const ctx = tool_context(chat_id, "main", { signal: parent.controller.signal });
  try {
    const pending = continue_agent_tool.execute(ctx, { agent_id: agent.agent_id, prompt: "discarded task" });
    await reading.promise;
    abort_turn(chat_id, new Error("parent stopped"));
    release.resolve();
    await assert.rejects(pending, /parent stopped/);
    assert.equal(agent.runs.length, 1);
    assert.equal((await load_context(agent)).at(-1)?.content, "first answer");
  } finally {
    release.resolve();
    unregister_active(chat_id, parent.message_id);
  }
  const next = new AbortController();
  const retry = await continue_agent_tool.execute(tool_context(chat_id, "main", { signal: next.signal }), { agent_id: agent.agent_id, prompt: "retry" });
  assert.equal(retry.status, "done");
  next.abort();
  await Promise.all(live_runs().map((run) => run.done));
  assert.deepEqual(agent.runs.map((run) => [run.prompt, run.status]), [["initial", "completed"], ["retry", "completed"]]);
});
