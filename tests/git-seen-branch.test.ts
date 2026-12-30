import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, beforeEach, test } from "node:test";
import { build, type Plugin } from "esbuild";
import type { SeenBranch } from "../shared/ipc/git-actions.ts";
import { git, repo_with, scratch, skip_without_git, write } from "./git-kit.ts";
import { identity_config } from "./git-write-kit.ts";

let ipc: any;

const options = { skip: skip_without_git };

const stub_path = path.resolve("tests/git-seen-branch-stub.ts");

const stubs: Plugin = {
  name: "git-seen-branch-stubs",
  setup: (build_api) => {
    build_api.onResolve({ filter: /^electron$|[\/]app[\/]window\.ts$|[\/]project[\/]files-root\.ts$/ }, () => ({ path: stub_path }));
    build_api.onResolve({ filter: /^\.\/(index|gh-cli)\.ts$/ }, (args) => (/[\\/]electron[\\/]github$/.test(args.resolveDir) ? { path: stub_path } : undefined));
  },
};

before(async () => {
  if (!skip_without_git) await identity_config();
  const entry = [
    'export { register_git_actions_ipc } from "./electron/ipc/git-actions.ts";',
    'export { git_service, init_git } from "./electron/git/index.ts";',
    'export { gh, handlers, trusted_event } from "./tests/git-seen-branch-stub.ts";',
  ].join("\n");
  const result = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent", plugins: [stubs] });
  const bundle = path.join(await scratch("seen-branch-bundle"), "seen-branch.mjs");
  await fs.writeFile(bundle, result.outputFiles[0].contents);
  ipc = await import(pathToFileURL(bundle).href);
  ipc.init_git({ turn_chats: () => [], chat_root: async () => null, agent_roots: () => [], background_roots: () => [] });
  ipc.register_git_actions_ipc();
});

after(() => ipc?.git_service.stop());

beforeEach(() => {
  ipc.gh.created.length = 0;
  ipc.gh.before_status = () => undefined;
});

const call = (name: string, ...args: unknown[]) => ipc.handlers.get(name)(ipc.trusted_event, ...args);

const tip = (root: string, ref: string): string => git(root, "rev-parse", ref).trim();

const commit = async (root: string, file: string) => {
  await write(root, { [file]: `${file}\n` });
  git(root, "add", file);
  git(root, "commit", "-q", "-m", file);
};

const feature_repo = async (prefix: string) => {
  const root = await repo_with(prefix, { "a.txt": "a\n" });
  const bare = path.join(await scratch(`${prefix}-bare`), "r.git");
  git(root, "init", "-q", "--bare", "-b", "main", bare);
  git(root, "remote", "add", "origin", `file:///${bare.replaceAll("\\", "/")}`);
  git(root, "checkout", "-q", "-b", "feature");
  git(root, "push", "-q", "-u", "origin", "feature");
  await commit(root, "seen.txt");
  const seen: SeenBranch = { branch: "feature", head: tip(root, "HEAD") };
  ipc.git_service.bind({ path: root, name: path.basename(root), kind: "project" });
  for (let waited = 0; !ipc.git_service.repo_view(root); waited += 50) {
    assert.ok(waited < 20_000, `no repository view for ${root} within 20 s`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { root, bare, seen, pushed: tip(bare, "feature"), scope: { chat_id: null, project_path: root } };
};

const switch_to_other = async (root: string) => {
  git(root, "checkout", "-q", "-b", "other");
  await commit(root, "other.txt");
};

const request = { title: "Feature", body: "Text of feature", base: "main" };

test("Push sends exactly the branch and commit the user saw", options, async () => {
  const { root, bare, seen, scope } = await feature_repo("seen-push");
  assert.deepEqual(await call("git:push", scope, seen), { kind: "done", remote: "origin", branch: "feature" });
  assert.equal(tip(bare, "feature"), seen.head);
  assert.equal(tip(root, "feature@{upstream}"), seen.head);
});

test("Push right after a commit made in the app sends that commit, because the shown view already has it", options, async () => {
  const { root, bare, scope } = await feature_repo("seen-push-committed");
  await write(root, { "a.txt": "changed\n" });
  const committed = await call("git:commit_changes", scope, "Change a");
  assert.equal(committed.kind, "done");
  const shown = ipc.git_service.repo_view(root);
  assert.deepEqual([shown.branch.name, shown.head], ["feature", committed.hash]);
  assert.deepEqual(await call("git:push", scope, { branch: shown.branch.name, head: shown.head }), { kind: "done", remote: "origin", branch: "feature" });
  assert.equal(tip(bare, "feature"), committed.hash);
});

test("Create PR right after a commit made in the app proposes the branch with that commit", options, async () => {
  const { root, bare, scope } = await feature_repo("seen-pr-committed");
  await write(root, { "a.txt": "changed\n" });
  const committed = await call("git:commit_changes", scope, "Change a");
  const shown = ipc.git_service.repo_view(root);
  assert.equal((await call("github:create_pr", scope, request, { branch: shown.branch.name, head: shown.head })).kind, "done");
  assert.equal(tip(bare, "feature"), committed.hash);
});

test("Push is refused when a commit made outside the app moved the branch after the user saw it", options, async () => {
  const { root, bare, seen, pushed, scope } = await feature_repo("seen-push-moved");
  await commit(root, "unseen.txt");
  const result = await call("git:push", scope, seen);
  assert.equal(result.kind, "error");
  assert.match(result.error.detail, /the checkout moved from feature at .* to feature at .*, nothing was sent/);
  assert.equal(tip(bare, "feature"), pushed);
});

test("a commit ends when the folder is closed before its view was read", options, async () => {
  const { root, scope } = await feature_repo("seen-commit-closed");
  await write(root, { "a.txt": "changed\n" });
  const before = tip(root, "HEAD");
  const committing = call("git:commit_changes", scope, "Change a");
  while (tip(root, "HEAD") === before) await new Promise((resolve) => setTimeout(resolve, 10));
  ipc.git_service.stop();
  assert.equal((await committing).kind, "done");
});

test("Push is refused when another branch is checked out than the user saw, nothing reaches its upstream", options, async () => {
  const { root, bare, seen, pushed, scope } = await feature_repo("seen-push-switched");
  await switch_to_other(root);
  const result = await call("git:push", scope, seen);
  assert.equal(result.kind, "error");
  assert.match(result.error.detail, /feature.*other/);
  assert.equal(tip(bare, "feature"), pushed);
});

test("Create PR is refused when the branch was switched while the GitHub CLI was checked", options, async () => {
  const { root, bare, seen, pushed, scope } = await feature_repo("seen-pr-switched");
  ipc.gh.before_status = () => switch_to_other(root);
  const result = await call("github:create_pr", scope, request, seen);
  assert.equal(result.kind, "failed");
  assert.match(result.error, /feature.*other/);
  assert.deepEqual(ipc.gh.created, []);
  assert.equal(tip(bare, "feature"), pushed);
  assert.throws(() => tip(bare, "refs/heads/other"));
});

test("Create PR pushes the seen commit and proposes the seen branch", options, async () => {
  const { bare, seen, scope } = await feature_repo("seen-pr");
  const result = await call("github:create_pr", scope, request, seen);
  assert.equal(result.kind, "done");
  assert.equal(tip(bare, "feature"), seen.head);
  assert.equal(ipc.gh.created.length, 1);
  assert.equal(ipc.gh.created[0][ipc.gh.created[0].indexOf("--head") + 1], "feature");
});

test("Push and Create PR need the branch and commit the user saw", async () => {
  const scope = { chat_id: null, project_path: "D:/nowhere" };
  await assert.rejects(call("git:push", scope), /shown branch must be an object/);
  await assert.rejects(call("github:create_pr", scope, request, { branch: "feature" }), /shown commit must be a string/);
});
