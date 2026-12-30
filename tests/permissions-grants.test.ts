import assert from "node:assert/strict";
import { test } from "node:test";
import { prefix_grants } from "../electron/permissions/decisions.ts";
import { covering_prefixes, suggest_prefix, type PrefixGrant } from "../electron/permissions/grants.ts";
import type { HumanDecision } from "../shared/approval.ts";

const grant_covers = (command: string, grants: PrefixGrant[]) => covering_prefixes(command, grants).length > 0;

const grant = (prefix: string, example = prefix): PrefixGrant => ({ prefix, example });

test("suggested prefixes take the command and its first plain argument", () => {
  assert.equal(suggest_prefix("npm run build"), "npm run");
  assert.equal(suggest_prefix("git commit -m 'x'"), "git commit");
  assert.equal(suggest_prefix("python scripts/build.py --fast"), "python scripts/build.py");
  assert.equal(suggest_prefix("cargo"), "cargo");
  assert.equal(suggest_prefix("npm install; npm install lodash"), "npm install");
  assert.equal(suggest_prefix("npm run build 2>&1 | Select-Object -Last 40"), "npm run");
  assert.equal(suggest_prefix("npm install; cargo build"), null);
  assert.equal(suggest_prefix("& 'C:/tools/x.exe' run"), null);
  assert.equal(suggest_prefix("$x = 1"), null);
});

test("no suggestion falls back to a bare command or covers deleting and killing", () => {
  assert.equal(suggest_prefix("Remove-Item -Recurse -Force dist"), null);
  assert.equal(suggest_prefix("Remove-Item dist"), null);
  assert.equal(suggest_prefix("Stop-Process -Name overlay"), null);
  assert.equal(suggest_prefix("node --test x.ts"), null);
  assert.equal(suggest_prefix("git -C D:/x status"), null);
  assert.equal(suggest_prefix("Get-ChildItem -Recurse"), null);
  assert.equal(suggest_prefix("git status"), "git status");
  assert.equal(grant_covers("git status --short", [grant("git status")]), false);
  assert.equal(grant_covers("git status", [grant("git status")]), true);
});

test("a prefix grant covers a command only when every acting statement matches", () => {
  const grants = [grant("npm run", "npm run build")];
  assert.equal(grant_covers("npm run build", grants), true);
  assert.equal(grant_covers("NPM   RUN test", grants), true);
  assert.equal(grant_covers("npm run build | Select-Object -Last 20", grants), true);
  assert.equal(grant_covers("npm run-script build", grants), false);
  assert.equal(grant_covers("npm run build; Remove-Item dist -Recurse", grants), false);
  assert.equal(grant_covers("npm run build && npm run test", grants), true);
  assert.equal(grant_covers("npm run build $(Remove-Item x)", grants), false);
  assert.equal(grant_covers("npm run build", []), false);
});

test("a grant never covers a flag the approved command did not use", () => {
  const install = [grant("npm install", "npm install lodash")];
  assert.equal(grant_covers("npm install left-pad", install), true);
  assert.equal(grant_covers("npm install -g typescript", install), false);
  assert.equal(grant_covers("npm install --global typescript", install), false);
  assert.equal(grant_covers("npm i --location=global typescript", install), false);
  const release = [grant("cargo build", "cargo build --release")];
  assert.equal(grant_covers("cargo build --release", release), true);
  assert.equal(grant_covers("cargo build --release --target x86_64-pc-windows-msvc", release), false);
  assert.equal(grant_covers("npm run test -- --watch", [grant("npm run", "npm run build")]), false);
});

test("several prefixes together can cover a multi-statement command, deletions never", () => {
  assert.equal(grant_covers("npm install; cargo build", [grant("npm install")]), false);
  assert.equal(grant_covers("npm install; cargo build", [grant("npm install"), grant("cargo build")]), true);
  assert.equal(grant_covers("Remove-Item dist", [grant("Remove-Item", "Remove-Item dist")]), false);
  assert.equal(grant_covers("Stop-Process -Name overlay", [grant("Stop-Process", "Stop-Process -Name overlay")]), false);
});

const both_shells = ["powershell", "posix"] as const;

test("a grant for a plain push does not cover a force push or the deletion of a remote branch", () => {
  const push = [grant("git push", "git push origin main")];
  for (const shell of both_shells) {
    for (const command of ["git push origin +main", "git push origin +HEAD:main", 'git push origin "+main"', "git push origin :main", "git push origin ':main'", 'git push origin main "--force"', "git push origin main '-f'", "git push origin main --force"]) {
      assert.deepEqual(covering_prefixes(command, push, shell), [], `${shell}: ${command}`);
    }
    for (const command of ["git push origin main", "git push origin feature/x", "git push origin HEAD:main", 'git push "origin" "main"', "GIT  PUSH origin main"]) {
      assert.deepEqual(covering_prefixes(command, push, shell), ["git push"], `${shell}: ${command}`);
    }
    assert.deepEqual(covering_prefixes("git push origin +topic", [grant("git push", "git push origin +main")], shell), ["git push"]);
    assert.deepEqual(covering_prefixes("git push origin :topic", [grant("git push", "git push origin +main")], shell), []);
  }
  assert.deepEqual(covering_prefixes("git push origin main \\--force", push, "posix"), []);
  assert.deepEqual(covering_prefixes("git push origin main `--force", push, "powershell"), []);
});

test("a grant tells the flags of a program apart by case, those of a cmdlet and Windows switches not", () => {
  for (const shell of both_shells) {
    assert.deepEqual(covering_prefixes("git branch -D unmerged", [grant("git branch", "git branch -d merged")], shell), [], shell);
    assert.deepEqual(covering_prefixes("git checkout -B main", [grant("git checkout", "git checkout -b topic")], shell), [], shell);
    assert.deepEqual(covering_prefixes("git branch -d other", [grant("git branch", "git branch -d merged")], shell), ["git branch"], shell);
    assert.deepEqual(covering_prefixes("git checkout -b other", [grant("git checkout", "git checkout -b topic")], shell), ["git checkout"], shell);
  }
  assert.equal(grant_covers("New-Item other -itemtype Directory", [grant("New-Item", "New-Item build -ItemType Directory")]), true);
  assert.equal(grant_covers("msbuild App.sln /P:Configuration=Debug", [grant("msbuild App.sln", "msbuild App.sln /p:Configuration=Release")]), true);
});

test("quoted text that only starts with a dash is no flag", () => {
  const commit = [grant("git commit", "git commit -m 'first'")];
  assert.equal(grant_covers('git commit -m "- second point"', commit), true);
  assert.equal(grant_covers("git commit -m 'x' '--amend'", commit), false);
});

test("a grant stored by an earlier version still covers the plain command", () => {
  const stored: HumanDecision = { id: "d1", at: 1, actor: "main", tool: "run_command", subject: "git push origin main", cwd: "D:/project", approved: true, grant: "prefix", feedback: "", reason: "", grant_prefix: "git push" };
  const grants = prefix_grants([stored], "powershell");
  assert.deepEqual(grants, [{ prefix: "git push", example: "git push origin main" }]);
  assert.equal(grant_covers("git push origin release", grants), true);
  assert.equal(grant_covers("git push origin +main", grants), false);
});
