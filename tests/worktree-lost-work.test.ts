import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { before, test } from "node:test";
import type { ChatMeta, ChatWorktree } from "../shared/chat.ts";
import { delete_chat } from "../electron/chats/store.ts";
import { create_agent_worktree, release_agent_worktree } from "../electron/workflows/isolation.ts";
import { create_worktree_chat } from "../electron/worktrees/create.ts";
import { ledger_add, ledger_entries } from "../electron/worktrees/ledger.ts";
import { remove_tree } from "../electron/worktrees/links.ts";
import { release_worktree } from "../electron/worktrees/remove.ts";
import { restore_worktree } from "../electron/worktrees/restore.ts";
import { sweep_worktree_ledger } from "../electron/worktrees/sweep.ts";
import { target_work } from "../electron/worktrees/work.ts";
import { set_storage_root } from "../electron/storage/paths.ts";
import { git, repo_with, scratch, skip_without_git, write } from "./git-kit.ts";
import { commit_all, exists, listed_project, project_repo, worktree_env } from "./worktree-kit.ts";

const options = { skip: skip_without_git };

before(async () => {
  if (!skip_without_git) await worktree_env();
});

const worktree_of = (meta: ChatMeta): ChatWorktree => {
  assert.ok(meta.worktree);
  return meta.worktree;
};

const branches = (dir: string) => git(dir, "for-each-ref", "--format=%(refname:strip=2)", "refs/heads/").split(/\r?\n/).filter(Boolean);

const branch_tip = (dir: string, name: string): string | null => (branches(dir).includes(name) ? git(dir, "rev-parse", `refs/heads/${name}`).trim() : null);

const detached_chat = async (project: string, seed: string) => {
  const meta = await create_worktree_chat(project, seed);
  const tree = worktree_of(meta);
  git(tree.path, "checkout", "-q", "--detach");
  await write(tree.path, { "work.txt": "detached work\n" });
  commit_all(tree.path, "detached work");
  return { meta, tree, commit: git(tree.path, "rev-parse", "HEAD").trim() };
};

const remove_chat = async (meta: ChatMeta) => {
  await delete_chat(meta.id);
  await release_worktree({ chat_id: meta.id, project_path: meta.project_path, worktree: worktree_of(meta), settled: Promise.resolve() });
};

const work_of = async (meta: ChatMeta) => (await target_work({ kind: "chats", chat_ids: [meta.id] }))[0];

test("deleting a chat on a detached HEAD puts its commits on the branch the warning named", options, async () => {
  const project = await project_repo("wt-detached");
  const { meta, tree, commit } = await detached_chat(project, "detached commits");
  const work = await work_of(meta);
  await remove_chat(meta);
  assert.equal(await exists(tree.path), false);
  assert.equal(branch_tip(project, `${tree.branch}-2`), commit);
  assert.notEqual(branch_tip(project, tree.branch), commit);
  assert.deepEqual([work?.branch, work?.unpushed, work?.kept_on], [tree.branch, 1, `${tree.branch}-2`]);
  assert.deepEqual(await ledger_entries(), []);
});

test("a detached HEAD whose commit a branch already holds gets no new branch and the warning names that branch", options, async () => {
  const project = await project_repo("wt-detached-held");
  const { meta, tree } = await detached_chat(project, "held commits");
  git(tree.path, "branch", "holder");
  const before_delete = branches(project);
  assert.equal((await work_of(meta))?.kept_on, "holder");
  await remove_chat(meta);
  assert.deepEqual(branches(project), before_delete);
});

test("a removal the last run left behind keeps the detached commits too", options, async () => {
  const project = await project_repo("wt-detached-sweep");
  const { meta, tree, commit } = await detached_chat(project, "swept commits");
  await delete_chat(meta.id);
  await ledger_add({ path: tree.path, project_path: project, state: "removing", at: new Date().toISOString(), keep_as: tree.branch });
  await sweep_worktree_ledger();
  assert.equal(await exists(tree.path), false);
  assert.equal(branch_tip(project, `${tree.branch}-2`), commit);
});

test("a missing worktree folder on a detached HEAD keeps its commits through a restore", options, async () => {
  const project = await project_repo("wt-detached-missing");
  const { meta, tree, commit } = await detached_chat(project, "missing commits");
  await remove_tree(path.dirname(tree.path));
  const work = await work_of(meta);
  await restore_worktree(meta.id);
  assert.equal(branch_tip(project, `${tree.branch}-2`), commit);
  assert.deepEqual([work?.missing, work?.unpushed, work?.kept_on], [true, 1, `${tree.branch}-2`]);
});

test("detached commits are kept when the data folder is reached through a junction, with the worktree folder there or missing", options, async () => {
  const { root } = await worktree_env();
  const link = path.join(await scratch("wt-junction"), "data");
  await fs.symlink(root, link, "junction");
  set_storage_root(link);
  try {
    const project = await project_repo("wt-detached-junction");
    const present = await detached_chat(project, "junction present");
    assert.ok(present.tree.path.startsWith(link));
    assert.equal((await work_of(present.meta))?.kept_on, `${present.tree.branch}-2`);
    await remove_chat(present.meta);
    assert.equal(await exists(present.tree.path), false);
    assert.equal(branch_tip(project, `${present.tree.branch}-2`), present.commit);
    const missing = await detached_chat(project, "junction missing");
    await write(missing.tree.path, { "more.txt": "more\n" });
    commit_all(missing.tree.path, "more detached work");
    const last = git(missing.tree.path, "rev-parse", "HEAD").trim();
    await remove_tree(path.dirname(missing.tree.path));
    const work = await work_of(missing.meta);
    assert.deepEqual([work?.missing, work?.unpushed, work?.kept_on], [true, 2, `${missing.tree.branch}-2`]);
    await remove_chat(missing.meta);
    assert.equal(branch_tip(project, `${missing.tree.branch}-2`), last);
  } finally {
    set_storage_root(root);
    await fs.unlink(link);
  }
});

test("a worktree folder is deleted when the project folder is no longer a Git repository", options, async () => {
  const project = await project_repo("wt-repo-gone");
  const { meta, tree } = await detached_chat(project, "repository gone");
  await fs.rm(path.join(project, ".git"), { recursive: true, force: true });
  await remove_chat(meta);
  assert.equal(await exists(path.dirname(tree.path)), false);
  assert.deepEqual(await ledger_entries(), []);
});

test("a removal the last run could not finish because the repository was gone is finished at the next start", options, async () => {
  const project = await project_repo("wt-repo-gone-sweep");
  const { meta, tree } = await detached_chat(project, "repository gone sweep");
  await delete_chat(meta.id);
  await ledger_add({ path: tree.path, project_path: project, state: "removing", at: new Date().toISOString(), keep_as: tree.branch });
  await fs.rm(path.join(project, ".git"), { recursive: true, force: true });
  await sweep_worktree_ledger();
  assert.equal(await exists(path.dirname(tree.path)), false);
  assert.deepEqual(await ledger_entries(), []);
});

test("a repository Git cannot read right now keeps the worktree until its commits can be kept", options, async () => {
  const project = await project_repo("wt-repo-broken");
  const { meta, tree, commit } = await detached_chat(project, "repository broken");
  const config = path.join(project, ".git", "config");
  const text = await fs.readFile(config, "utf8");
  await fs.writeFile(config, "[core\n");
  await assert.rejects(remove_chat(meta), /bad config/);
  assert.equal(await exists(tree.path), true);
  assert.equal((await ledger_entries()).length, 1);
  await fs.writeFile(config, `${text}[core]\n\tbare = true\n`);
  await sweep_worktree_ledger();
  assert.equal(await exists(tree.path), false);
  assert.equal(branch_tip(project, `${tree.branch}-2`), commit);
  assert.deepEqual(await ledger_entries(), []);
});

const linked_project = async () => {
  const main = await repo_with("wt-linked-main", { "README.md": "readme\n" });
  const project = path.join(await scratch("wt-linked"), "feature");
  git(main, "worktree", "add", "-q", "-b", "feature", project);
  return { project: await listed_project(project), repository: path.join(main, ".git") };
};

const separate_project = async () => {
  const repository = path.join(await scratch("wt-separate-dir"), "repository");
  const project = await scratch("wt-separate");
  git(project, "init", "-q", "-b", "main", "--separate-git-dir", repository);
  await write(project, { "README.md": "readme\n" });
  commit_all(project, "init");
  return { project: await listed_project(project), repository };
};

for (const [name, make] of [["is a linked worktree", linked_project], ["has a separate git folder", separate_project]] as const) {
  test(`a worktree folder is deleted when the project ${name} and its repository was deleted, at once and at the next start`, options, async () => {
    const { project, repository } = await make();
    const now = await detached_chat(project, "gitfile gone");
    const later = await detached_chat(project, "gitfile gone sweep");
    await delete_chat(later.meta.id);
    await fs.rm(repository, { recursive: true, force: true });
    await remove_chat(now.meta);
    assert.equal(await exists(path.dirname(now.tree.path)), false);
    await ledger_add({ path: later.tree.path, project_path: project, state: "removing", at: new Date().toISOString(), keep_as: later.tree.branch });
    await sweep_worktree_ledger();
    assert.equal(await exists(path.dirname(later.tree.path)), false);
    assert.deepEqual(await ledger_entries(), []);
  });
}

test("a linked project whose own entry is gone keeps the worktree while the repository with its commits is still there", options, async () => {
  const { project, repository } = await linked_project();
  const { meta, tree, commit } = await detached_chat(project, "entry gone");
  const entry = path.join(repository, "worktrees", "feature");
  const aside = path.join(repository, "feature-aside");
  await fs.rename(entry, aside);
  await assert.rejects(remove_chat(meta), /not a git repository/);
  assert.equal(await exists(tree.path), true);
  await fs.rename(aside, entry);
  await sweep_worktree_ledger();
  assert.equal(await exists(tree.path), false);
  assert.ok(branches(repository).some((name) => branch_tip(repository, name) === commit));
  assert.deepEqual(await ledger_entries(), []);
});

test("files that appear after the worktree was reported clean keep the folder when the chat is deleted", options, async () => {
  const project = await project_repo("wt-late-work");
  const meta = await create_worktree_chat(project, "late work");
  const tree = worktree_of(meta);
  assert.equal((await work_of(meta))?.changed, 0);
  await write(tree.path, { "late.txt": "late\n" });
  await remove_chat(meta);
  assert.equal(await fs.readFile(path.join(tree.path, "late.txt"), "utf8"), "late\n");
  await sweep_worktree_ledger();
  assert.equal(await exists(path.join(tree.path, "late.txt")), true);
  assert.deepEqual(await ledger_entries(), []);
});

test("changes the user was told about are deleted with the folder, also when more arrived", options, async () => {
  const project = await project_repo("wt-known-work");
  const meta = await create_worktree_chat(project, "known work");
  const tree = worktree_of(meta);
  await write(tree.path, { "known.txt": "known\n" });
  assert.equal((await work_of(meta))?.changed, 1);
  await write(tree.path, { "more.txt": "more\n" });
  await remove_chat(meta);
  assert.equal(await exists(tree.path), false);
});

test("an agent worktree whose only output is a file Git ignores is kept", options, async () => {
  const project = await project_repo("wt-ignored-output", { ".gitignore": "node_modules/\noutputs/\n" });
  const tree = await create_agent_worktree(project, project, "ignored output");
  await write(tree.dir, { "outputs/report.md": "report\n" });
  assert.equal(await release_agent_worktree(tree), true);
  assert.equal(await fs.readFile(path.join(tree.dir, "outputs", "report.md"), "utf8"), "report\n");
  assert.ok(branches(project).includes(tree.branch));
});

test("the linked node_modules and unchanged copied files do not keep an agent worktree, an edited copy does", options, async () => {
  const project = await project_repo("wt-ignored-copies", { ".gitignore": "node_modules/\nlocal/\n.env*\n", ".worktreeinclude": ".env.local\nlocal/\n" });
  await write(project, { "node_modules/pkg/index.js": "1\n", ".env.local": "A=1\n", "local/deep/a.json": "{}\n" });
  const untouched = await create_agent_worktree(project, project, "copies untouched");
  assert.equal(await exists(path.join(untouched.dir, "local", "deep", "a.json")), true);
  assert.equal(await release_agent_worktree(untouched), false);
  assert.equal(await exists(untouched.path), false);
  assert.equal(await exists(path.join(project, "node_modules", "pkg", "index.js")), true);
  const edited = await create_agent_worktree(project, project, "copies edited");
  await write(edited.dir, { "local/deep/a.json": '{"b":1}\n' });
  assert.equal(await release_agent_worktree(edited), true);
});

test("a retry after a failed setup step finishes the setup instead of reporting success", options, async () => {
  const project = await project_repo("wt-restore-retry", { ".worktreeinclude": ".env.local\n" });
  await write(project, { ".env.local": "A=1\n", "node_modules/pkg/index.js": "1\n" });
  const meta = await create_worktree_chat(project, "retry restore");
  const tree = worktree_of(meta);
  await remove_tree(path.dirname(tree.path));
  const real_copy = fs.copyFile;
  fs.copyFile = async () => {
    throw new Error("copy refused");
  };
  try {
    await assert.rejects(restore_worktree(meta.id), /copy \.worktreeinclude files.*copy refused/);
  } finally {
    fs.copyFile = real_copy;
  }
  assert.equal(await exists(path.join(tree.path, ".env.local")), false);
  await restore_worktree(meta.id);
  assert.equal(await fs.readFile(path.join(tree.path, ".env.local"), "utf8"), "A=1\n");
  assert.equal((await fs.lstat(path.join(tree.path, "node_modules"))).isSymbolicLink(), true);
});
