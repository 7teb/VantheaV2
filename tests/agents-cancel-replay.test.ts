import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { cancel_agent, continue_agent, deploy_agent } from "../electron/agents/runner.ts";
import { load_context } from "../electron/agents/store.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import { forget_chat_reads } from "../electron/project/read-ledger.ts";
import { shell_spawners } from "../electron/shell/process.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { set_storage_root } from "../electron/storage/paths.ts";
import { write_file_tool } from "../electron/tools/fs/write.ts";
import { completed, events, project, request, root, scripts, start_runner, stop_runner, tools } from "./agents-runner-harness.ts";
import { assert_tool_protocol, tool_contents } from "./concurrent-kit.ts";
import { hook, set_hooks, start_settings } from "./hooks-kit.ts";
import { calls, deferred, sender_of, stepper } from "./peer-flow-kit.ts";

test("cancelling during PostToolUse replays the committed write and leaves the queued write unstarted", async (t) => {
  await start_runner();
  const task = request("write both", { mode: "full" });
  t.after(async () => {
    await forget_chat_reads(task.chat_id);
    await writes_settled(path.join(root, "agents", "index.json"));
    await stop_runner();
  });
  set_storage_root(root);
  await start_settings(root);
  await set_hooks({ global: [hook({ event: "PostToolUse", matcher: "write_file" })], projects: {} });
  const after_write = deferred();
  t.mock.method(shell_spawners, "powershell", () => {
    after_write.resolve();
    return new EventEmitter();
  });
  tools.push(write_file_tool);
  const resumed: ApiMessage[] = [];
  scripts.set(task.prompt, stepper([
    async () => calls(["write_file", { path: "first.txt", content: "written" }], ["write_file", { path: "second.txt", content: "queued" }]),
    async (messages) => {
      resumed.push(...messages);
      return completed({ content: "Continued." });
    },
  ]));
  const { agent, live } = sender_of(deploy_agent(task));
  await after_write.promise;
  assert.equal(await fs.readFile(path.join(project, "first.txt"), "utf8"), "written");
  assert.equal(cancel_agent(agent), true);
  await live.done;
  assert.deepEqual(await fs.readdir(project), ["first.txt"]);
  const run_events = events.filter((event) => event.run_id === live.run_id);
  const result = run_events.find((event) => event.type === "tool_end");
  assert.equal(result?.status, "done");
  assert.match(result.result_text, /Created first.txt/);
  assert.deepEqual(run_events.filter((event) => event.type === "end").map((event) => event.status), ["stopped"]);
  const saved = await load_context(agent);
  const next = sender_of(await continue_agent(agent, request("continue")));
  await next.live.done;
  assert.equal(next.run.status, "completed");
  for (const messages of [saved, resumed]) {
    assert_tool_protocol(messages);
    assert.deepEqual(tool_contents(messages), [result.result_text, "[not executed: the run stopped before this call ran]"]);
  }
});
