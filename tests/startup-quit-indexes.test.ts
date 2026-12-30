import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { create_agent, begin_run, end_run, init_agent_store, list_agents, save_index_sync } from "../electron/agents/store.ts";
import { init_background, list_background, shutdown_background_sync } from "../electron/background/manager.ts";
import { writes_settled } from "../electron/storage/json-file.ts";

let root = "";

before(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), "vx-startup-quit-"));
});

after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const quit_during_read = (t: TestContext, file: string, quit: () => void) => {
  const read = fsp.readFile.bind(fsp);
  let text = "";
  t.mock.method(fsp, "readFile", async (...args: Parameters<typeof fsp.readFile>) => {
    if (args[0] === file && !text) {
      quit();
      text = fs.readFileSync(file, "utf8");
    }
    return read(...args);
  });
  return () => text;
};

test("quitting while the agent index is still being read keeps the stored agents", async (t) => {
  const dir = path.join(root, "agents");
  const file = path.join(dir, "index.json");
  await init_agent_store(dir);
  const agent = create_agent({ chat_id: "c", name: "Scout", description: "", topic: "", scope: [], model: "m", effort: "", profile: "explore", without_tools: [], project_root: root });
  end_run(agent.agent_id, begin_run(agent, "go", "parent").run_id, "completed", "done");
  await writes_settled(file);
  const stored = fs.readFileSync(file, "utf8");
  const after_quit = quit_during_read(t, file, save_index_sync);
  await init_agent_store(dir);
  assert.equal(after_quit(), stored);
  assert.deepEqual(list_agents("c").map((entry) => entry.agent_id), [agent.agent_id]);
});

test("quitting while the background task list is still being read keeps the stored tasks", async (t) => {
  const data_file = path.join(root, "background.json");
  const task = { id: "bg_one", chat_id: "c", name: "build", command: "npm run build", shell: "powershell", cwd: ".", status: "completed", exit_code: 0, started_at: "2026-12-30T10:00:00.000Z", ended_at: "2026-12-30T10:01:00.000Z", project_root: root, turn_id: "t", output: "done" };
  fs.writeFileSync(data_file, JSON.stringify({ version: 1, tasks: [task] }));
  const after_quit = quit_during_read(t, data_file, shutdown_background_sync);
  const stored = fs.readFileSync(data_file, "utf8");
  await init_background({ data_file });
  assert.equal(after_quit(), stored);
  assert.deepEqual(list_background("c").map((entry) => entry.id), ["bg_one"]);
});
