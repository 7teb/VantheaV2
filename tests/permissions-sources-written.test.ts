import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { after, test } from "node:test";
import { inspect_command_sources } from "../electron/permissions/sources.ts";
import { fixture_env, type FixtureEnv } from "./sources-fixture.ts";

const wipe = "Remove-Item C:\\Windows\\System32 -Recurse";
const places: FixtureEnv[] = [];

after(async () => {
  for (const place of places) for (const dir of [place.root, place.temp]) await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const project = async (files: Record<string, string>) => {
  const place = await fixture_env(files);
  places.push(place);
  return (command: string) => inspect_command_sources(place.root, place.root, command, { chat_id: "written-now", chat_started_at: Number.POSITIVE_INFINITY, env: place.env });
};

const kept_on_disk = [
  "if (-not (Test-Path go.ps1)) { Set-Content go.ps1 'Write-Output ok' }; ./go.ps1",
  "if (Test-Path other) { Set-Content go.ps1 'Write-Output ok' } else { Write-Output no }; ./go.ps1",
  "Test-Path go.ps1 || Set-Content go.ps1 'Write-Output ok'; ./go.ps1",
  "foreach ($name in $names) { Set-Content go.ps1 'Write-Output ok' }; ./go.ps1",
  "function build { Set-Content go.ps1 'Write-Output ok' }; ./go.ps1",
  "try { Get-Item x } catch { Set-Content go.ps1 'Write-Output ok' }; ./go.ps1",
  "if ($first) { ./make.ps1 }; ./go.ps1",
  "'Write-Output ok' | Out-File -Append go.ps1; ./go.ps1",
  "'Write-Output ok' | Out-File go.ps1 -App; ./go.ps1",
  "'Write-Output ok' | Out-File -NoClobber go.ps1; ./go.ps1",
  "New-Item go.ps1 -Value 'Write-Output ok'; ./go.ps1",
  "Set-Content go.ps1 'Write-Output ok' -WhatIf; ./go.ps1",
  "Set-Content go.ps1 -Stream note -Value 'x'; ./go.ps1",
];

test("a script that a command only extends or writes under a condition is inspected as it is on disk", async () => {
  const inspect = await project({ "go.ps1": wipe, "make.ps1": "Set-Content go.ps1 'Write-Output ok'" });
  for (const command of kept_on_disk) {
    const sources = await inspect(command);
    const script = sources.files.find((file) => file.path === "go.ps1");
    assert.equal(sources.catastrophic.length, 1, command);
    assert.deepEqual([script?.role, script?.text], ["started", wipe], command);
    assert.ok(!sources.notes.some((note) => note.startsWith("script written by this command before it runs: ")), command);
  }
});

test("a script that a command replaces as a whole is still judged by the new text alone", async () => {
  const inspect = await project({ "go.ps1": wipe });
  for (const command of [
    "Set-Content go.ps1 'Write-Output ok'; ./go.ps1",
    "Set-Content -Path go.ps1 -Value 'Write-Output ok' -Encoding utf8 -Force; ./go.ps1",
    "'Write-Output ok' | Out-File go.ps1 -Encoding utf8 -NoNewline; ./go.ps1",
    "New-Item go.ps1 -Value 'Write-Output ok' -Force; ./go.ps1",
    "try { Set-Content go.ps1 'Write-Output ok' } catch { exit 1 }; ./go.ps1",
    "if ($true) { Set-Content go.ps1 'Write-Output no' }; Set-Content go.ps1 'Write-Output ok'; ./go.ps1",
  ]) {
    const sources = await inspect(command);
    assert.deepEqual(sources.catastrophic, [], command);
    assert.notEqual(sources.files.find((file) => file.path === "go.ps1")?.role, "started", command);
    assert.ok(sources.notes.some((note) => note.startsWith("script written by this command before it runs: ")), command);
  }
  assert.equal((await inspect(`Set-Content go.ps1 '${wipe}'; ./go.ps1`)).catastrophic.length, 1);
});

test("a new script raises nothing, however the command writes it, and every part of it is inspected", async () => {
  const inspect = await project({ "readme.txt": "x" });
  for (const command of kept_on_disk.filter((entry) => !entry.includes("make.ps1"))) {
    const sources = await inspect(command);
    assert.deepEqual([sources.gaps, sources.catastrophic], [[], []], command);
  }
  const parts = await inspect("'$target = \"C:\\Windows\"' | Out-File new.ps1; 'Remove-Item $target -Recurse' | Out-File -Append new.ps1; ./new.ps1");
  assert.equal(parts.catastrophic.length, 1);
});

test("text appended to an existing script is judged together with that script", async () => {
  const inspect = await project({ "go.ps1": "$target = 'C:\\Windows'" });
  assert.equal((await inspect("'Remove-Item $target -Recurse' | Out-File -Append go.ps1; ./go.ps1")).catastrophic.length, 1);
  assert.deepEqual((await inspect("'Write-Output $target' | Out-File -Append go.ps1; ./go.ps1")).catastrophic, []);
});

test("a script written in the same block or && chain before it starts is judged by the new text alone", async () => {
  const inspect = await project({ "go.ps1": wipe, "sub/readme.txt": "x", "make.ps1": "Set-Content go.ps1 'Write-Output ok'; ./go.ps1" });
  for (const command of [
    "if ($?) { Set-Content go.ps1 'Write-Output ok'; ./go.ps1 }",
    "if ($?) { Set-Content go.ps1 'Write-Output ok'; if ($?) { ./go.ps1 } }",
    "cd sub && Set-Content ../go.ps1 'Write-Output ok' && ../go.ps1",
    "Test-Path x || Test-Path y && Set-Content go.ps1 'Write-Output ok' && Get-Item go.ps1 && ./go.ps1",
    "foreach ($name in $names) { Set-Content go.ps1 'Write-Output ok'; ./go.ps1 }",
    "if ($a) { Set-Content go.ps1 'Write-Output a'; ./go.ps1 } else { Set-Content go.ps1 'Write-Output b'; ./go.ps1 }",
    "if ($?) { ./make.ps1 }",
  ]) {
    const sources = await inspect(command);
    assert.deepEqual(sources.catastrophic, [], command);
    assert.notEqual(sources.files.find((file) => file.path === "go.ps1")?.role, "started", command);
  }
});

test("a script written in another block or behind || is still inspected as it is on disk", async () => {
  const inspect = await project({ "go.ps1": wipe });
  for (const command of [
    "if ($a) { Set-Content go.ps1 'Write-Output ok' } else { ./go.ps1 }",
    "if ($a) { Set-Content go.ps1 'Write-Output ok'; ./go.ps1 }; ./go.ps1",
    "if ($a) { if ($b) { Set-Content go.ps1 'Write-Output ok' }; ./go.ps1 }",
    "Test-Path x || Set-Content go.ps1 'Write-Output ok' && ./go.ps1",
    "Test-Path x && Set-Content go.ps1 'Write-Output ok' || ./go.ps1",
    "Test-Path x && Set-Content go.ps1 'Write-Output ok'; ./go.ps1",
    "if ($a) { './go.ps1'; ./go.ps1; Set-Content go.ps1 'Write-Output ok' }",
  ]) assert.equal((await inspect(command)).catastrophic.length, 1, command);
  assert.equal((await inspect(`Set-Content go.ps1 'Write-Output ok'; ./go.ps1; Set-Content go.ps1 '${wipe}'; ./go.ps1`)).catastrophic.length, 1);
});
