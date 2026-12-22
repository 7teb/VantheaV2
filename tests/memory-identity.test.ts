import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { create_chat, flush_all_sync } from "../electron/chats/store.ts";
import { chat_home_of } from "../electron/chats/workspace.ts";
import { init_memory, scoped_memories } from "../electron/memory/store.ts";
import { path_key, set_storage_root } from "../electron/storage/paths.ts";
import { memory_tools } from "../electron/tools/memory/index.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { boot_chats, make_root } from "./fixtures/legacy/harness.ts";

let root = "";

before(async () => {
  root = await make_root("vx-memory-identity-");
  set_storage_root(root);
  await boot_chats(root);
  await init_memory({ file: path.join(root, "memories.json"), legacy_file: path.join(root, "memories-v2.json") });
});

after(async () => {
  flush_all_sync();
  await fs.rm(root, { recursive: true, force: true });
});

test("remember in a worktree chat stores the rule under the project, not under the worktree folder", async () => {
  const project = path.join(root, "projects", "shop");
  const worktree_path = path.join(root, "v2", "worktrees", "0a1b2c3d", "shop");
  const meta = await create_chat(project, { path: worktree_path, prefix: "", branch: "vx/shop", base: "c".repeat(40), created_at: "2026-10-26T10:00:00.000Z" });
  assert.equal(await chat_home_of(meta.id), project);
  const remember = memory_tools.find((tool) => tool.spec.name === "remember");
  assert.ok(remember);
  const ctx = {
    chat_id: meta.id,
    project_root: worktree_path,
    mode: "ask",
    turn_id: "turn-1",
    signal: new AbortController().signal,
    approve: async () => ({ approved: true }),
  } as unknown as ToolContext;
  const outcome = await remember.execute(ctx, { text: "In this repo run npm run package after changes.", kind: "project_rule" });
  assert.equal(outcome.status, "done");
  const [saved] = scoped_memories(project);
  assert.equal(saved?.scope, "project");
  assert.equal(saved?.project_path, path_key(project));
  await assert.rejects(chat_home_of("no-such-chat"), /chat no-such-chat not found/);
});

test("list_memories and forget reach only global memories and those of the chat's own project", async () => {
  const tool = (name: string) => {
    const found = memory_tools.find((entry) => entry.spec.name === name);
    assert.ok(found);
    return found;
  };
  const car = await create_chat(path.join(root, "projects", "car"));
  const bus = await create_chat(path.join(root, "projects", "bus"));
  const run = (chat_id: string, name: string, args: Record<string, unknown>) =>
    tool(name).execute({ chat_id, turn_id: "turn-2", signal: new AbortController().signal } as unknown as ToolContext, args);
  await run(bus.id, "remember", { text: "The bus mod builds with make.", kind: "project_rule" });
  await run(car.id, "remember", { text: "The car renders headless.", kind: "project_rule" });
  await run(bus.id, "remember", { text: "The user wants short answers.", kind: "global_preference" });

  const listed = (await run(car.id, "list_memories", {})).text;
  assert.match(listed, /^2 saved memories/);
  assert.match(listed, /The car renders headless\./);
  assert.match(listed, /The user wants short answers\./);
  assert.doesNotMatch(listed, /bus mod/);

  const refused = await run(car.id, "forget", { id: "The bus mod builds with make." });
  assert.equal(refused.status, "failed");
  assert.match((await run(bus.id, "list_memories", {})).text, /The bus mod builds with make\./);
  assert.equal((await run(bus.id, "forget", { id: "The bus mod builds with make." })).status, "done");
});
