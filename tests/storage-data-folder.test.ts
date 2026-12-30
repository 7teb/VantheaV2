import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { last_move_error, location_file, move_marker, read_location, require_data_drive, resolve_data_root, sweep_old_root, write_location } from "../electron/storage/location.ts";
import { mirror_tree, type MirrorProgress } from "../electron/storage/mirror.ts";
import { default_data_root } from "../electron/storage/paths.ts";
import { apply_data_move, plan_data_move } from "../electron/storage/relocate.ts";

let base = "";

const fresh = async (name: string) => {
  const dir = path.join(base, name);
  await fs.mkdir(dir, { recursive: true });
  return dir;
};

const put = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

const read_json = async (file: string): Promise<unknown> => JSON.parse(await fs.readFile(file, "utf8"));

const exists = (target: string) =>
  fs.lstat(target).then(
    () => true,
    () => false,
  );

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "vx-data-folder-"));
});

after(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

test("mirroring copies new and changed files, removes stale ones, keeps the marker, recreates junctions and skips files whose size and time match", async () => {
  const outside = await fresh("mirror-outside");
  await put(path.join(outside, "big.bin"), "never copied");
  const source = await fresh("mirror-source");
  await put(path.join(source, "settings.json"), "{\"language\":\"de\"}");
  await put(path.join(source, "chats", "data", "a.vxc"), "chat a");
  await put(path.join(source, "same.txt"), "yyyy");
  await fs.mkdir(path.join(source, "worktrees", "holder", "leaf"), { recursive: true });
  await fs.symlink(outside, path.join(source, "worktrees", "holder", "leaf", "node_modules"), "junction");
  const target = await fresh("mirror-target");
  await put(path.join(target, "settings.json"), "{\"language\":\"en\"}");
  const earlier = (await fs.stat(path.join(source, "settings.json"))).mtimeMs / 1000 - 60;
  await fs.utimes(path.join(target, "settings.json"), earlier, earlier);
  await put(path.join(target, "stale.txt"), "gone");
  await put(path.join(target, "old-dir", "inner.txt"), "gone");
  await put(path.join(target, move_marker), "{}");
  await put(path.join(target, "same.txt"), "xxxx");
  const stamp = (await fs.stat(path.join(source, "same.txt"))).mtimeMs / 1000;
  await fs.utimes(path.join(target, "same.txt"), stamp, stamp);
  const seen: MirrorProgress[] = [];

  await mirror_tree(source, target, { keep: new Set([move_marker]), live: false, on_progress: (progress) => seen.push(progress) });

  assert.equal(await fs.readFile(path.join(target, "settings.json"), "utf8"), "{\"language\":\"de\"}");
  assert.equal(await fs.readFile(path.join(target, "chats", "data", "a.vxc"), "utf8"), "chat a");
  assert.equal(await fs.readFile(path.join(target, "same.txt"), "utf8"), "xxxx");
  assert.equal(await exists(path.join(target, "stale.txt")), false);
  assert.equal(await exists(path.join(target, "old-dir")), false);
  assert.equal(await exists(path.join(target, move_marker)), true);
  const link = path.join(target, "worktrees", "holder", "leaf", "node_modules");
  assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
  assert.equal(path.resolve(await fs.readlink(link)).toLowerCase(), path.resolve(outside).toLowerCase());
  assert.equal(await exists(path.join(outside, "big.bin")), true);
  const last = seen.at(-1);
  assert.ok(last);
  assert.equal(last.done, last.total);
  assert.equal(last.total, Buffer.byteLength("{\"language\":\"de\"}") + Buffer.byteLength("chat a") + 4);
});

test("a file written moments before the live copy is copied again by the final pass even when a later write keeps its size and time stamp", async () => {
  const source = await fresh("live-source");
  const target = await fresh("live-target");
  const file = path.join(source, "index.json");
  await put(file, "{\"v\":1}");
  const written = (await fs.stat(file)).mtimeMs / 1000;

  await mirror_tree(source, target, { keep: new Set(), live: true });
  await fs.writeFile(file, "{\"v\":2}");
  await fs.utimes(file, written, written);
  await mirror_tree(source, target, { keep: new Set(), live: false });

  assert.equal(await fs.readFile(path.join(target, "index.json"), "utf8"), "{\"v\":2}");
  assert.equal((await fs.stat(path.join(target, "index.json"))).mtimeMs, (await fs.stat(file)).mtimeMs);
});

test("a pending move finishes at startup, moves stored paths with the data except Claude Code session folders and deletes the old folder afterwards", async () => {
  const user_data = await fresh("startup-app");
  const from = default_data_root(user_data);
  const to = await fresh("startup-target");
  await put(path.join(to, move_marker), "{}");
  const workspace = path.join(from, "workspaces", "chat-1");
  await put(path.join(workspace, "notes.txt"), "work");
  await put(path.join(from, "settings.json"), "{}");
  await put(path.join(from, "chats", "index.json"), JSON.stringify({ chats: [{ id: "chat-1", worktree: { path: path.join(from, "worktrees", "h", "leaf"), prefix: "" } }] }));
  await put(
    path.join(from, "agents", "index.json"),
    JSON.stringify({ agents: [{ agent_id: "a1", project_root: workspace, claude_session: { session_id: "s1", cwd: workspace }, note: `Report file: ${workspace}` }] }),
  );
  await write_location(user_data, { path: from, move_to: to });

  const resolved = await resolve_data_root(user_data);

  assert.deepEqual(resolved, { root: to, moved_from: from });
  assert.equal(await fs.readFile(path.join(to, "workspaces", "chat-1", "notes.txt"), "utf8"), "work");
  assert.equal(await exists(path.join(to, move_marker)), false);
  const chats = (await read_json(path.join(to, "chats", "index.json"))) as { chats: { worktree: { path: string } }[] };
  assert.equal(chats.chats[0].worktree.path, path.join(to, "worktrees", "h", "leaf"));
  const agents = (await read_json(path.join(to, "agents", "index.json"))) as { agents: { project_root: string; claude_session: { cwd: string }; note: string }[] };
  assert.equal(agents.agents[0].project_root, path.join(to, "workspaces", "chat-1"));
  assert.equal(agents.agents[0].claude_session.cwd, workspace);
  assert.equal(agents.agents[0].note, `Report file: ${workspace}`);
  assert.deepEqual(await read_location(user_data), { path: to, remove: from });

  await sweep_old_root(user_data);

  assert.equal(await exists(from), false);
  assert.deepEqual(await read_location(user_data), { path: to });
});

test("a move with read-only and hidden files written moments before finishes after the restart, also into a folder that already holds their copies", async () => {
  const user_data = await fresh("read-only-app");
  const root = default_data_root(user_data);
  const target = await fresh("read-only-target");
  const objects = path.join("turn-diffs", "chat-1", "objects", "32");
  const object = path.join(root, objects, "f95c");
  const hidden = path.join(root, "workspaces", "chat-1", "hidden.txt");
  await put(path.join(root, "settings.json"), "{}");
  await put(object, "first");
  await fs.chmod(object, 0o444);
  await put(hidden, "hidden");
  execFileSync("attrib", ["+h", hidden]);

  assert.equal(await apply_data_move(user_data, root, target, () => undefined), "move");
  await write_location(user_data, { path: root });
  assert.equal(await apply_data_move(user_data, root, target, () => undefined), "move");
  await fs.chmod(object, 0o666);
  await fs.writeFile(object, "second");
  await fs.chmod(object, 0o444);

  assert.deepEqual(await resolve_data_root(user_data), { root: target, moved_from: root });
  assert.equal(await fs.readFile(path.join(target, objects, "f95c"), "utf8"), "second");
  assert.equal((await fs.stat(path.join(target, objects, "f95c"))).mode & 0o200, 0);
  assert.equal(await fs.readFile(path.join(target, "workspaces", "chat-1", "hidden.txt"), "utf8"), "hidden");
  await sweep_old_root(user_data);
  assert.equal(await exists(root), false);
});

test("a source file that cannot be read still fails the copy with its own error", async () => {
  const source = await fresh("locked-source");
  const target = await fresh("locked-target");
  await put(path.join(source, "a.txt"), "a");
  const real_copy = fs.copyFile;
  fs.copyFile = async () => {
    throw Object.assign(new Error("EPERM: operation not permitted, copyfile"), { code: "EPERM" });
  };
  try {
    await assert.rejects(mirror_tree(source, target, { keep: new Set(), live: false }), /EPERM: operation not permitted, copyfile/);
  } finally {
    fs.copyFile = real_copy;
  }
});

test("a pending move whose source is gone keeps the old folder, drops the move and reports why", async () => {
  const user_data = await fresh("failed-app");
  const from = path.join(base, "failed-missing");
  const to = await fresh("failed-target");
  await write_location(user_data, { path: from, move_to: to });

  const resolved = await resolve_data_root(user_data);

  assert.deepEqual(resolved, { root: from, moved_from: null });
  assert.match(last_move_error() ?? "", /does not exist/);
  assert.deepEqual(await read_location(user_data), { path: from });
});

test("a data folder on a drive that is gone stops the startup with a message that names the folder", async () => {
  await require_data_drive(path.join(base, "not-created-yet"));
  const letters = "ZYXWVUTSRQPONM".split("");
  const present = await Promise.all(letters.map((letter) => fs.stat(`${letter}:\\`).then(() => true, () => false)));
  const missing = letters[present.indexOf(false)];
  assert.ok(missing);
  const user_data = await fresh("missing-drive-app");
  await write_location(user_data, { path: `${missing}:\\VantheaX` });
  const { root } = await resolve_data_root(user_data);
  await assert.rejects(require_data_drive(root), { message: `Your data folder ${missing}:\\VantheaX can't be reached. Connect the drive and start VantheaX again.` });
});

test("a corrupt pointer stops the startup instead of silently falling back to the default folder", async () => {
  const user_data = await fresh("corrupt-app");
  await put(location_file(user_data), "{not json");
  await assert.rejects(resolve_data_root(user_data), /not valid JSON/);
});

test("the chosen folder decides between moving, using existing data and refusing", async () => {
  const root = await fresh("plan-root");
  await put(path.join(root, "settings.json"), "{}");
  await put(path.join(root, "chats", "data", "a.vxc"), "12345");
  const empty = await fresh("plan-empty");
  const holding = await fresh("plan-holding");
  await put(path.join(holding, "settings.json"), "{}");
  await fs.mkdir(path.join(holding, "chats"));
  const unrelated = await fresh("plan-unrelated");
  await put(path.join(unrelated, "photo.jpg"), "x");
  const resumed = await fresh("plan-resumed");
  await put(path.join(resumed, move_marker), "{}");
  await put(path.join(resumed, "settings.json"), "{}");
  await fs.mkdir(path.join(resumed, "chats"));
  const nested = path.join(root, "inner");
  await fs.mkdir(nested);

  const outcome = async (target: string) => {
    const plan = await plan_data_move(root, target);
    return plan.kind === "refused" ? plan.reason : plan.kind;
  };

  assert.deepEqual(await plan_data_move(root, empty), { kind: "move", target: empty, bytes: 7 });
  assert.deepEqual(await plan_data_move(root, holding), { kind: "adopt", target: holding });
  assert.equal(await outcome(resumed), "move");
  assert.equal(await outcome(unrelated), "not_empty");
  assert.equal(await outcome(root), "current");
  assert.equal(await outcome(nested), "overlap");
  assert.equal(await outcome(base), "overlap");
});

test("applying a move copies ahead and leaves the switch to the next start, applying existing data only points there", async () => {
  const user_data = await fresh("apply-app");
  const root = await fresh("apply-root");
  await put(path.join(root, "settings.json"), "{}");
  await put(path.join(root, "chats", "index.json"), "{}");
  const target = await fresh("apply-target");

  assert.equal(await apply_data_move(user_data, root, target, () => undefined), "move");
  assert.equal(await fs.readFile(path.join(target, "settings.json"), "utf8"), "{}");
  assert.equal(await exists(path.join(target, move_marker)), true);
  assert.deepEqual(await read_location(user_data), { path: root, move_to: target });

  const other_app = await fresh("apply-other-app");
  const holding = await fresh("apply-holding");
  await put(path.join(holding, "settings.json"), "{}");
  await fs.mkdir(path.join(holding, "chats"));
  assert.equal(await apply_data_move(other_app, root, holding, () => undefined), "adopt");
  assert.deepEqual(await read_location(other_app), { path: holding });
});
