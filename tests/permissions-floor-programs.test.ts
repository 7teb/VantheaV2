import assert from "node:assert/strict";
import { test } from "node:test";
import { command_floor, floor_reason, type FloorScope } from "../electron/permissions/floor.ts";
import { app_reason, format_reason, partition_reason, system_delete_reason } from "../electron/permissions/floor-shared.ts";
import { suggest_prefix } from "../electron/permissions/grants.ts";

const home = String.raw`C:\Users\floor-user`;

Object.assign(process.env, { USERPROFILE: home, APPDATA: home + String.raw`\AppData\Roaming`, WINDIR: String.raw`C:\Windows` });

const scope: FloorScope = { app_roots: [home + String.raw`\AppData\Roaming\VantheaX`], project_root: String.raw`D:\project`, cwd: String.raw`D:\project` };

test("the short cmd spellings of a delete are blocked like the spaced ones", () => {
  for (const command of [
    String.raw`cmd /c rd/s/q C:\Windows`,
    String.raw`cmd /c "rd/s/q C:\Windows"`,
    String.raw`cmd /c rmdir/s /q C:\Windows`,
    String.raw`cmd /c del/f/s/q C:\Windows\System32`,
    String.raw`cmd /c "@rd /s /q C:\Windows"`,
    String.raw`cmd /c "echo hi & @rd/s/q C:\Windows"`,
    String.raw`cmd /c "r^d /s /q C:\Win^dows"`,
    "R\`emove-Item C:\\Windows -Recurse",
    "Remove\`-Item C:\\Windows -Recurse",
  ]) assert.equal(floor_reason(command, scope), system_delete_reason, command);
  for (const command of ["cmd //c 'rd/s/q C:\\Windows'", "cmd //c '@rd /s /q C:\\Windows'", "cmd //c 'r^d /s /q C:\\Win^dows'", "cd /c && cmd //c 'rd/s/q Windows'"]) {
    assert.equal(floor_reason(command, scope, "posix"), system_delete_reason, command);
  }
  assert.equal(floor_reason(String.raw`cmd /c rd/s/q %APPDATA%\VantheaX`, scope), app_reason);
  assert.equal(floor_reason("R\`emove-Item $env:APPDATA\\VantheaX -Recurse", scope), app_reason);
});

test("a batch file with the short spellings is recognised as well", () => {
  for (const script of ["@echo off\r\n@rd /s /q C:\\Windows\r\n", "@echo off\r\nrd/s/q C:\\Windows\r\n", "del/f/s/q ^\r\n  C:\\Windows\\System32\r\n"]) {
    assert.equal(command_floor(script, scope, "cmd").reason, system_delete_reason, JSON.stringify(script));
  }
  assert.equal(command_floor("@echo off\r\n@rd/s/q build\r\n@del/q *.obj\r\ncall npm run build\r\n", scope, "cmd").reason, "");
});

test("ordinary cmd work still passes in the short spellings", () => {
  for (const command of [
    "cmd /c rd/s/q build",
    String.raw`cmd /c del/f/s/q build\*.obj`,
    'cmd /c "@echo off & dir"',
    'cmd /c "npm install @types/node"',
    'cmd /c "echo a^&b"',
    'cmd /c "type a.txt | findstr ^foo"',
    String.raw`cmd /c "rg ""del/f"" C:\Windows"`,
  ]) assert.equal(floor_reason(command, scope), "", command);
  assert.equal(suggest_prefix("cmd /c del/q build"), null);
});

test("diskpart, bcdedit and format.com are blocked when they are started by their full path", () => {
  for (const [command, reason] of [
    [String.raw`C:\Windows\System32\diskpart.exe /s x.txt`, partition_reason],
    [String.raw`& "C:\Windows\System32\diskpart.exe" /s x.txt`, partition_reason],
    [String.raw`& $env:windir\System32\diskpart.exe /s x.txt`, partition_reason],
    [String.raw`$tool = 'C:\Windows\System32\diskpart.exe'; & $tool /s x.txt`, partition_reason],
    [String.raw`'list disk' | C:\Windows\System32\diskpart.exe`, partition_reason],
    [String.raw`if ($true) { C:/Windows/System32/bcdedit.exe /set safeboot minimal }`, partition_reason],
    [String.raw`$out = C:\Windows\System32\bcdedit.exe /set safeboot minimal`, partition_reason],
    [String.raw`Start-Process C:\Windows\System32\diskpart.exe -ArgumentList '/s x.txt' -Verb RunAs`, partition_reason],
    [String.raw`Start-Process -Verb RunAs -FilePath "C:\Windows\System32\diskpart.exe"`, partition_reason],
    [String.raw`cmd /c C:\Windows\System32\diskpart.exe /s x.txt`, partition_reason],
    [String.raw`C:\Windows\System32\format.com D: /q`, format_reason],
    [String.raw`& "C:\Windows\System32\format.com" /q D:`, format_reason],
    [String.raw`Start-Process C:\Windows\System32\format.com -ArgumentList 'D: /q'`, format_reason],
    [String.raw`cmd /c start "" C:\Windows\System32\diskpart.exe`, partition_reason],
    ["cmd /c format/fs:ntfs/q D:", format_reason],
  ] as const) assert.equal(floor_reason(command, scope), reason, command);
  for (const [command, reason] of [
    ["/c/Windows/System32/diskpart.exe /s x", partition_reason],
    ['"/c/Windows/System32/diskpart.exe" /s x', partition_reason],
    ["/c/Windows/System32/format.com D: //q", format_reason],
    ["C:/Windows/System32/format.com //q D:", format_reason],
    ["winpty /c/Windows/System32/format.com D:", format_reason],
    ["cmd //c 'C:\\Windows\\System32\\format.com D: /q'", format_reason],
  ] as const) assert.equal(floor_reason(command, scope, "posix"), reason, command);
});

test("naming these programs, project formatters and look-alikes still pass", () => {
  for (const command of [
    "dotnet format",
    String.raw`dotnet format .\App.sln --verify-no-changes`,
    "ruff format src",
    "npm run format",
    String.raw`.\tools\format.ps1 D:\project\src`,
    String.raw`.\scripts\format.exe D:`,
    "Get-Process | Format-Table",
    String.raw`Test-Path C:\Windows\System32\bcdedit.exe`,
    String.raw`$p = "C:\Windows\System32\diskpart.exe"; Test-Path $p`,
    String.raw`@("C:\Windows\System32\diskpart.exe", "C:\Windows\System32\bcdedit.exe") | ForEach-Object { Test-Path $_ }`,
    String.raw`Get-FileHash C:\Windows\System32\format.com`,
    String.raw`C:\Windows\System32\format.com /?`,
    String.raw`Start-Process explorer.exe -ArgumentList '/select,C:\Windows\System32\diskpart.exe'`,
    String.raw`Start-Process notepad.exe C:\project\diskpart.txt`,
  ]) assert.equal(floor_reason(command, scope), "", command);
  for (const command of ["dotnet format ./App.sln", "./scripts/format C:/project/src", "ls -la /c/Windows/System32/format.com", "which format.com"]) {
    assert.equal(floor_reason(command, scope, "posix"), "", command);
  }
});

test("a quiet cmd delete is blocked after do, else and an if condition too", () => {
  for (const command of [
    'for %d in (C:\\Windows C:\\Users) do @rd /s /q %d',
    'for /d %d in (C:\\Windows\\*) do @rd /s /q %d',
    'if exist C:\\Windows @rd /s /q C:\\Windows',
    'if exist C:\\Windows @rd/s/q C:\\Windows',
    'if exist x (echo x) else @del /s /q C:\\Windows',
  ]) {
    assert.equal(floor_reason(`cmd /c "${command}"`, scope), system_delete_reason, command);
    assert.equal(floor_reason(`@echo off\r\n${command.replaceAll("%d", "%%d")}\r\n`, scope, "cmd"), system_delete_reason, command);
  }
  for (const command of [
    'for /d %d in (packages\\*) do @rd /s /q %d\\dist',
    'if exist build @rd /s /q build',
    'npm install @types/node @format/core @del/tool D:',
    'for %f in (*.obj) do @del /q %f',
  ]) assert.equal(floor_reason(`cmd /c "${command}"`, scope), "", command);
});

test("diskpart, bcdedit and format.com are blocked in cmd when quoted or started through start and call", () => {
  for (const [command, reason] of [
    [String.raw`"C:\Windows\System32\diskpart.exe" /s x.txt`, partition_reason],
    [String.raw`"%SystemRoot%\System32\diskpart.exe" /s x.txt`, partition_reason],
    [String.raw`"C:\Windows\System32\bcdedit.exe" /set safeboot minimal`, partition_reason],
    [String.raw`start /wait C:\Windows\System32\diskpart.exe /s x.txt`, partition_reason],
    [String.raw`start "Disk" /d "C:\temp" /min "C:\Windows\System32\diskpart.exe" /s x.txt`, partition_reason],
    [String.raw`start /wait C:\Windows\System32\format.com D:`, format_reason],
    [String.raw`call C:\Windows\System32\diskpart.exe /s x.txt`, partition_reason],
    [String.raw`call "C:\Windows\System32\format.com" D: /q`, format_reason],
  ] as const) {
    assert.equal(floor_reason(`cmd /c '${command}'`, scope), reason, command);
    assert.equal(floor_reason(`cmd //c '${command}'`, scope, "posix"), reason, command);
    assert.equal(floor_reason(`@echo off\r\n${command}\r\n`, scope, "cmd"), reason, command);
  }
  for (const command of [
    String.raw`"C:\Program Files\Git\bin\git.exe" status`,
    String.raw`start "" notepad C:\Windows\System32\bcdedit.exe`,
    String.raw`start /wait notepad D:\project\diskpart.txt`,
    String.raw`call build.bat C:\Windows\System32\diskpart.exe`,
    String.raw`for %p in ("C:\Windows\System32\diskpart.exe") do @echo %p`,
    "call npm run format",
  ]) assert.equal(floor_reason(`cmd /c '${command}'`, scope), "", command);
  assert.equal(floor_reason(String.raw`& { "C:\Windows\System32\diskpart.exe" }`, scope), "");
});
