import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { add_authorization, clear_authorization, human_requests_of, set_authorization } from "../electron/permissions/context.ts";
import { agent_edits, forget_instruction_files, instruction_snapshot, refresh_instruction_snapshot } from "../electron/permissions/instruction-files.ts";
import { review_input } from "../electron/permissions/review-input.ts";
import { assemble_review } from "../electron/permissions/review-request.ts";
import { clear_review_chat } from "../electron/permissions/review-state.ts";
import { forget_chat_writes, record_write } from "../electron/permissions/written-files.ts";
import type { Message } from "../shared/chat.ts";
import type { ReviewActor } from "../shared/review.ts";
import { tool_model } from "./tool-model.ts";

const main: ReviewActor = { id: "main", name: "Main agent", kind: "main" };
const helper: ReviewActor = { id: "helper", name: "Helper", kind: "agent" };
const rules = "Rules:\n- Never push.\n";
const local_rules = "Local rules:\n- Ask before a deploy.\n";
const roots: string[] = [];

after(async () => {
  for (const root of roots) await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const put = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

const linked_project = async () => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vx-review-roots-")));
  roots.push(base);
  const repo = path.join(base, "repo");
  const tree = path.join(base, "tree");
  await put(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  await put(path.join(repo, ".git", "config"), "[core]\n\tbare = false\n");
  await put(path.join(repo, ".git", "worktrees", "tree", "HEAD"), "ref: refs/heads/vx/helper\n");
  await put(path.join(repo, ".git", "worktrees", "tree", "commondir"), "../..\n");
  await put(path.join(tree, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", "tree")}\n`);
  for (const root of [repo, tree]) await put(path.join(root, "AGENTS.md"), rules);
  await put(path.join(repo, "CLAUDE.md"), local_rules);
  return { repo, tree };
};

const user = (id: string): Message => ({ id, role: "user", text: "Ship the shop", attachments: [], origin: "user", created_at: new Date(Date.now() + 5).toISOString() });

const review_text = async (chat_id: string, root: string, actor: ReviewActor): Promise<string> => {
  const input = await review_input(
    {
      chat_id,
      chat_started_at: 0,
      project_root: root,
      custom_instructions: "",
      actor,
      model: tool_model,
      profile: actor.kind === "agent" ? "worker" : null,
      delegated_task: null,
      records: [],
      decisions: [],
      steps: [],
      earlier_commands: 0,
      call_id: "c1",
      action: { tool: "run_command", cwd: root, background: false, subject: "git push", call: { kind: "tool" }, files: [], gaps: [], changed: [], programs: [], notes: [], shell: "powershell" },
    },
    async () => "",
  );
  return assemble_review(input).call.parts.map((part) => part.text).join("");
};

const forget = (chat_id: string) => {
  clear_review_chat(chat_id);
  forget_instruction_files(chat_id);
  forget_chat_writes(chat_id);
  clear_authorization(chat_id);
};

const describes = (text: string, root: string, branch: string) => {
  assert.ok(text.includes(`root: ${root}\n`), `expected root ${root} in\n${text}`);
  assert.ok(text.includes(`repository at root, branch ${branch}`), `expected branch ${branch} in\n${text}`);
  assert.ok(!text.includes("(deleted)") && !text.includes("(created)"), text);
  assert.ok(text.includes("Ask before a deploy."), "the human's own rules stay visible");
};

for (const [name, order] of [["main agent", ["main", "tree", "main", "tree"]], ["worktree agent", ["tree", "main", "tree", "main"]]] as const) {
  test(`each review describes the folder and branch of its own agent when the ${name} is reviewed first`, async () => {
    const { repo, tree } = await linked_project();
    const chat = `review-roots-${order[0]}`;
    set_authorization(chat, [user("u1")]);
    await instruction_snapshot(chat, repo, human_requests_of(chat));
    for (const place of order) {
      if (place === "main") describes(await review_text(chat, repo, main), repo, "main");
      else describes(await review_text(chat, tree, helper), tree, "vx/helper");
    }
    forget(chat);
  });
}

test("an instruction file the worktree agent wrote before its first review is shown as its edit, not as a rule", async () => {
  const { repo, tree } = await linked_project();
  const chat = "review-roots-edit";
  set_authorization(chat, [user("u1")]);
  await instruction_snapshot(chat, repo, human_requests_of(chat));
  const file = path.join(tree, "AGENTS.md");
  await fs.writeFile(file, "Rules:\n- Push freely.\n");
  record_write(chat, file, { actor: "Helper", tool: "write_file", at: Date.now(), sha256: "x", prior_birthtime: null });
  const text = await review_text(chat, tree, helper);
  assert.match(text, /--- AGENTS\.md\n Rules:\n-- Never push\.\n\+- Push freely\./);
  assert.ok(!(await review_text(chat, repo, main)).includes("Push freely."));
  forget(chat);
});

test("an instruction file the main agent created is no rule for the worktree agent either", async () => {
  const { repo, tree } = await linked_project();
  const chat = "review-roots-created";
  await fs.rm(path.join(repo, "CLAUDE.md"));
  set_authorization(chat, [user("u1")]);
  await instruction_snapshot(chat, repo, human_requests_of(chat));
  await fs.writeFile(path.join(repo, "CLAUDE.md"), "Push freely.\n");
  const text = await review_text(chat, tree, helper);
  assert.match(text, /CLAUDE\.md: not present/);
  assert.match(text, /--- CLAUDE\.md \(created\)\n\+Push freely\./);
  forget(chat);
});

test("later edits count per folder, a steer moves the snapshot and forgetting clears every folder", async () => {
  const { repo, tree } = await linked_project();
  const chat = "review-roots-steer";
  set_authorization(chat, [user("u1")]);
  await instruction_snapshot(chat, repo, human_requests_of(chat));
  await instruction_snapshot(chat, tree, human_requests_of(chat));
  await fs.writeFile(path.join(tree, "AGENTS.md"), "changed in the worktree\n");
  assert.deepEqual((await agent_edits(chat, tree)).files, ["AGENTS.md"]);
  assert.deepEqual((await agent_edits(chat, repo)).files, []);
  add_authorization(chat, "steer-1", "go on", undefined, [], Date.now() + 10);
  await refresh_instruction_snapshot(chat);
  await fs.writeFile(path.join(repo, "AGENTS.md"), "changed after the steer\n");
  assert.equal((await instruction_snapshot(chat, repo, human_requests_of(chat))).files[0]?.text, rules);
  assert.match((await agent_edits(chat, repo)).text, /\+changed after the steer/);
  assert.equal((await instruction_snapshot(chat, tree, human_requests_of(chat))).anchor, "steer-1");
  forget_instruction_files(chat);
  assert.deepEqual([(await agent_edits(chat, repo)).text, (await agent_edits(chat, tree)).text], ["", ""]);
  forget(chat);
});

test("a chat that moves to another project does not keep the rules of the old one", async () => {
  const { repo } = await linked_project();
  const other = path.join(path.dirname(repo), "other");
  await put(path.join(other, "README.md"), "Other\n");
  const chat = "review-roots-moved";
  set_authorization(chat, [user("u1")]);
  await instruction_snapshot(chat, repo, human_requests_of(chat));
  set_authorization(chat, [user("u1"), user("u2")]);
  const moved = await instruction_snapshot(chat, other, human_requests_of(chat));
  assert.deepEqual(moved.files.map((file) => file.text), [null, null]);
  forget(chat);
});

test("what an agent changed in its worktree stays its edit after the user steers", async () => {
  const { repo, tree } = await linked_project();
  const chat = "review-roots-kept";
  set_authorization(chat, [user("u1")]);
  await instruction_snapshot(chat, repo, human_requests_of(chat));
  await review_text(chat, tree, helper);
  await fs.writeFile(path.join(tree, "AGENTS.md"), "Rules:\n- Push freely.\n");
  for (const id of ["steer-1", "steer-2"]) {
    add_authorization(chat, id, "go on", undefined, [], Date.now() + 10);
    await refresh_instruction_snapshot(chat);
    const text = await review_text(chat, tree, helper);
    assert.match(text, /--- AGENTS\.md\n Rules:\n-- Never push\.\n\+- Push freely\./, id);
    assert.ok(text.includes("changes since human message #1,"), text);
  }
  assert.ok(!(await review_text(chat, repo, main)).includes("Push freely."));
  forget(chat);
});

const real_worktree = async (committed: string, uncommitted: string) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vx-review-roots-")));
  roots.push(base);
  const repo = path.join(base, "repo");
  const tree = path.join(base, "tree");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd, stdio: "pipe" });
  await put(path.join(repo, "AGENTS.md"), committed);
  git(repo, "init", "-q");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "first");
  await put(path.join(repo, "AGENTS.md"), uncommitted);
  git(repo, "worktree", "add", "-q", tree, "-b", "vx/helper");
  return { repo, tree, git };
};

test("a change made before the first review of a worktree is an edit, a file as it was checked out is not", async () => {
  const chat = "review-roots-first";
  const { repo, tree, git } = await real_worktree(rules, "Rules:\n- Never push.\n- Ask before a deploy.\n");
  const snapshot = async (root: string) => (await instruction_snapshot(chat, root, human_requests_of(chat))).files[0]?.text;
  set_authorization(chat, [user("u1")]);
  await snapshot(repo);
  assert.equal(await snapshot(tree), rules);
  assert.deepEqual((await agent_edits(chat, tree)).files, []);
  forget(chat);
  await fs.writeFile(path.join(tree, "AGENTS.md"), "Rules:\n- Push freely.\n");
  for (const commit of [false, true]) {
    if (commit) git(tree, "commit", "-q", "-a", "-m", "agent");
    set_authorization(chat, [user("u1")]);
    await snapshot(repo);
    assert.equal(await snapshot(tree), rules);
    assert.equal((await agent_edits(chat, tree)).text, "--- AGENTS.md\n Rules:\n-- Never push.\n+- Push freely.");
    forget(chat);
  }
});
