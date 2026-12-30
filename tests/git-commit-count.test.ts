import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { GitView } from "../shared/git-view.ts";
import { commit_changes } from "../electron/git/commit-changes.ts";
import { create_git_session } from "../electron/git/session.ts";
import { default_readers } from "../electron/git/readers.ts";
import { commit_count } from "../src/state/git-count.ts";
import { git, quiet_fetcher, quiet_window, repo_with, skip_without_git, write } from "./git-kit.ts";
import { access_of, identity_config, repo_view, write_guard_of } from "./git-write-kit.ts";

const options = { skip: skip_without_git };

before(async () => {
  if (!skip_without_git) await identity_config();
});

test("the commit count is the number of files the commit takes from new folders", options, async () => {
  const root = await repo_with("count-folder", { "a.txt": "a\n", ".gitignore": "*.log\n" });
  const files = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`fresh/deep/f${index}.txt`, "x\n"]));
  await write(root, { ...files, "a.txt": "b\n", "fresh/.env": "T=1\n", "fresh/x.log": "log\n", "fresh/inner/i.txt": "i\n", "only/.env": "T=2\n" });
  git(`${root}/fresh/inner`, "init", "-q");
  git(`${root}/fresh/inner`, "add", "-A");
  git(`${root}/fresh/inner`, "commit", "-q", "-m", "inner");
  const view = await repo_view(root);
  const count = commit_count(view);
  const result = await commit_changes(await access_of(root), await write_guard_of(root), "Add folder");
  assert.equal(result.kind, "done");
  assert.equal(count, git(root, "show", "--name-only", "--format=", "HEAD").trim().split("\n").length);
  assert.equal(count, 21);
});

test("a file added to a new folder changes the published count", options, async () => {
  const root = await repo_with("count-live", { "a.txt": "a\n" });
  await write(root, { "fresh/one.txt": "1\n" });
  const views: GitView[] = [];
  const session = create_git_session({ path: root, name: "count", kind: "project" }, { readers: default_readers, publish: (_root, view) => views.push(view), window: quiet_window, fetcher: quiet_fetcher });
  const count_reaches = async (wanted: number) => {
    for (let waited = 0; waited < 20_000; waited += 50) {
      const view = views.at(-1);
      if (view?.kind === "repo" && commit_count(view) === wanted) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`the count never reached ${wanted}`);
  };
  try {
    await count_reaches(1);
    await write(root, { "fresh/two.txt": "2\n" });
    session.refresh();
    await count_reaches(2);
  } finally {
    session.stop();
  }
});
