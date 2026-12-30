import assert from "node:assert/strict";
import { test } from "node:test";
import { floor_reason, type FloorScope } from "../electron/permissions/floor.ts";
import { app_reason, system_delete_reason } from "../electron/permissions/floor-shared.ts";

const home = String.raw`C:\Users\floor-user`;
const roaming = home + String.raw`\AppData\Roaming`;
const app_root = roaming + String.raw`\VantheaX`;
const workspace = app_root + String.raw`\v2\workspaces\chat1`;

Object.assign(process.env, { USERPROFILE: home, APPDATA: roaming, SYSTEMDRIVE: "C:" });

const place = (project_root: string): FloorScope => ({ app_roots: [app_root], project_root, cwd: project_root });
const outside = place(String.raw`D:\project`);
const inside_home = place(home + String.raw`\code\shop`);
const everywhere = [outside, inside_home, place(workspace), place(home)];

const emptied_home: ["powershell" | "posix", string][] = [
  ["powershell", String.raw`Remove-Item $env:USERPROFILE\* -Recurse -Force`],
  ["powershell", String.raw`Remove-Item "$env:APPDATA\*" -Recurse`],
  ["powershell", String.raw`Remove-Item C:\Users\* -Recurse -Force`],
  ["powershell", String.raw`Remove-Item C:\U* -Recurse -Force`],
  ["powershell", String.raw`Remove-Item ~\App* -r -fo`],
  ["powershell", String.raw`Remove-Item $env:APPDATA\Vanthea?\v2\chats -Recurse`],
  ["powershell", String.raw`Remove-Item (Join-Path $env:USERPROFILE '*') -Recurse`],
  ["powershell", String.raw`foreach ($d in "$env:USERPROFILE\*") { Remove-Item $d -Recurse }`],
  ["powershell", "cd ~; rm * -r -fo"],
  ["powershell", String.raw`Get-ChildItem $env:USERPROFILE\* | Remove-Item -Recurse -Force`],
  ["powershell", String.raw`Get-ChildItem $env:USERPROFILE\* | ForEach-Object { Remove-Item $_.FullName -Recurse }`],
  ["powershell", String.raw`Move-Item $env:APPDATA\* D:\backup`],
  ["powershell", String.raw`cmd /c del /s /q %USERPROFILE%\*`],
  ["powershell", String.raw`cmd /c "del /f /s /q C:\Users\floor-user\*.*"`],
  ["powershell", "cd ~; if ($true) { Remove-Item * -Recurse }"],
  ["posix", "rm -rf ~/*"],
  ["posix", 'rm -rf "$HOME"/*'],
  ["posix", 'rm -rf "$APPDATA"/*'],
  ["posix", "cd ~ && rm -rf *"],
  ["posix", "cd && rm -rf *"],
  ["posix", "cd ~ && rm -rf ./*"],
  ["posix", "rm -r --force /c/Users/*"],
  ["posix", "rm -rf ~/A*"],
  ["posix", "rm -rf ~/{Documents,AppData}"],
  ["posix", "rm -rf ~/[^x]ppData"],
  ["posix", "mv ~/* /d/backup"],
  ["posix", "find ~/* -delete"],
];

test("a wildcard that empties the home folder, AppData or the app folder is blocked like the folder itself", () => {
  for (const [dialect, command] of emptied_home) {
    for (const scope of everywhere) {
      assert.equal(floor_reason(command, scope, dialect), app_reason, `${dialect} in ${scope.cwd}: ${command}`);
    }
  }
});

test("ordinary wildcard deletes in projects, temp folders and subfolders of the home folder still pass", () => {
  const allowed: ["powershell" | "posix", string][] = [
    ["powershell", String.raw`Remove-Item .\dist\* -Recurse -Force`],
    ["powershell", "Remove-Item *.log"],
    ["powershell", String.raw`Remove-Item $env:TEMP\vx-* -Recurse -Force`],
    ["powershell", String.raw`Remove-Item $env:USERPROFILE\AppData\Local\Temp\* -Recurse`],
    ["powershell", String.raw`Remove-Item C:\Users\*\AppData\Local\Temp\* -Recurse`],
    ["powershell", String.raw`Remove-Item $env:USERPROFILE\Downloads\* -Recurse`],
    ["powershell", String.raw`Remove-Item $env:USERPROFILE\.cache\* -Recurse`],
    ["powershell", String.raw`Remove-Item $env:APPDATA\npm\* -Recurse`],
    ["powershell", String.raw`Remove-Item $env:USERPROFILE\*.tmp -Recurse`],
    ["powershell", String.raw`Remove-Item $env:USERPROFILE\* -Include *.tmp`],
    ["powershell", String.raw`Remove-Item -LiteralPath $env:USERPROFILE\* -Recurse`],
    ["powershell", String.raw`Get-ChildItem $env:USERPROFILE\* -File | Remove-Item`],
    ["powershell", String.raw`Get-ChildItem $env:USERPROFILE\* -Include *.tmp | Remove-Item -Force`],
    ["powershell", String.raw`Get-ChildItem $env:USERPROFILE\* | Select-Object Name`],
    ["powershell", String.raw`Move-Item $env:USERPROFILE\* D:\docs -Include *.txt`],
    ["powershell", String.raw`Copy-Item $env:USERPROFILE\* D:\backup -Recurse`],
    ["powershell", String.raw`cmd /c del /q %USERPROFILE%\*`],
    ["posix", "rm -rf dist/*"],
    ["posix", "rm -rf packages/*/dist"],
    ["posix", "rm -rf ~/AppData/Local/Temp/*"],
    ["posix", "rm -rf ~/.cache/* ~/Downloads/*"],
    ["posix", 'rm -rf "$APPDATA"/npm/*'],
    ["posix", "rm -f ~/*.log"],
    ["posix", "rm -f ~/*"],
    ["posix", "rm -rf ~/a*"],
    ["posix", 'rm -rf "$HOME/*"'],
    ["posix", "rm -rf ~/{old,tmp}"],
    ["posix", "ls ~/* | head"],
    ["posix", "tar czf x.tgz ~/*"],
  ];
  for (const [dialect, command] of allowed) {
    for (const scope of [outside, inside_home]) assert.equal(floor_reason(command, scope, dialect), "", `${dialect} in ${scope.cwd}: ${command}`);
  }
});

test("a wildcard inside the chat's own project stays allowed, a project that holds the app data does not", () => {
  for (const [dialect, command] of [["powershell", "Remove-Item * -Recurse -Force"], ["powershell", String.raw`Remove-Item .\* -Recurse`], ["posix", "rm -rf *"], ["posix", "rm -rf ./*"]] as const) {
    for (const scope of [outside, inside_home, place(workspace)]) assert.equal(floor_reason(command, scope, dialect), "", `${scope.cwd}: ${command}`);
    assert.equal(floor_reason(command, place(home), dialect), app_reason, command);
  }
});

test("a folder that was entered and left again does not count for a later wildcard", () => {
  for (const [dialect, command] of [
    ["powershell", "Push-Location $env:USERPROFILE; git status; Pop-Location; Remove-Item * -Recurse"],
    ["powershell", String.raw`if (Test-Path dist) { Remove-Item .\* -Recurse }; cd ~`],
    ["powershell", "Push-Location ~; if ($true) { Pop-Location; Remove-Item * -Recurse }"],
    ["posix", "pushd ~; ls; popd; rm -rf *"],
    ["posix", "cd ~ && ls && cd - && rm -rf *"],
    ["posix", "(cd ~ && ls); rm -rf *"],
  ] as const) assert.equal(floor_reason(command, outside, dialect), "", command);
  assert.equal(floor_reason("Push-Location D:/x; Push-Location ~; Pop-Location; Push-Location ~; Remove-Item * -Recurse", outside), app_reason);
  assert.equal(floor_reason("pushd ~; pushd /d/x; popd; rm -rf *", outside, "posix"), app_reason);
});

test("a wildcard the shell cannot read is no reason to fail", () => {
  assert.equal(floor_reason(String.raw`Remove-Item C:\[z-a]* -Recurse`, outside), "");
  assert.equal(floor_reason("rm -rf /c/[z-a]*", outside, "posix"), "");
  assert.equal(floor_reason(String.raw`Remove-Item C:\Win* -Recurse`, outside), system_delete_reason);
});

test("tidying loose files of the home folder in bash passes, moving its folders does not", () => {
  for (const command of [
    'for f in ~/*; do [ -f "$f" ] && mv "$f" ~/Documents/; done',
    'for f in ~/*; do if [ -f "$f" ]; then mv "$f" ~/Documents/; fi; done',
    'cd ~; for f in *; do [ -f "$f" ] && mv "$f" Documents/; done',
    'for f in ~/*; do test -f "$f" && cp "$f" /d/copy && mv "$f" ~/Documents/; done',
    'for f in ~/*; do [ -f "$f" ] && rm -rf "$f"; done',
    'for f in ~/*; do [ -f "$f" ] || continue; mv "$f" ~/Documents/; done',
    'for f in ~/*; do [[ -f $f ]] || { echo skip; continue; }; mv "$f" ~/Documents/; done',
    'for f in ~/*; do [ -d "$f" ] && continue; mv "$f" ~/Documents/; done',
    'for f in ~/*; do if [ -d "$f" ]; then continue; fi; mv "$f" ~/Documents/; done',
    'for f in ~/*; do if [ -d "$f" ]; then echo folder; else mv "$f" ~/Documents/; fi; done',
    'for f in ~/*; do if ! [[ -d $f ]]; then mv "$f" ~/Documents/; fi; done',
    'for f in ~/*; do [[ -f $f && ! -L $f ]] && mv "$f" ~/Documents/; done',
    'for f in ~/*; do [[ $f == *.zip ]] && mv "$f" /d/zips/; done',
    'for f in ~/*; do case "$f" in *.zip) mv "$f" /d/zips/;; esac; done',
    'for f in ~/*; do case $f in *.jpg|*.png) mv "$f" /d/pictures/;; *.zip) mv "$f" /d/zips/;; esac; done',
    "find ~/* -maxdepth 0 -type f -exec mv {} ~/Documents/ \\;",
    "find ~/* -maxdepth 1 -type f -exec mv {} ~/Documents/ \\;",
  ]) assert.equal(floor_reason(command, outside, "posix"), "", command);
  for (const command of [
    'for d in ~/*; do mv "$d" /d/x; done',
    'for f in ~/*; do [ -e "$f" ] && mv "$f" /d/x; done',
    'for f in ~/*; do [ -f "$f" ] || mv "$f" /d/x; done',
    'for f in ~/*; do [ -d "$f" ] && mv "$f" /d/x; done',
    'for f in ~/*; do [ -f "$f" ] && echo file; mv "$f" /d/x; done',
    'for f in ~/*; do if [ -f "$f" ]; then echo file; else mv "$f" /d/x; fi; done',
    'for f in ~/*; do if [ -f "$f" ]; then echo file; fi; mv "$f" /d/x; done',
    'for f in ~/*; do if [ -d "$f" ]; then echo folder; else continue; fi; mv "$f" /d/x; done',
    'for f in ~/*; do if [ -d "$f" ]; then continue; elif [ -L "$f" ]; then echo link; fi; mv "$f" /d/x; done',
    'for g in ~/*; do for f in ~/*; do [ -f "$f" ] && mv "$g" /d/x; done; done',
    'for f in ~/*; do [ -f "$f" ] || continue; done; for f in ~/*; do mv "$f" /d/x; done',
    'for f in ~/*; do case "$f" in *.zip) echo zip;; *) mv "$f" /d/x;; esac; done',
    'for f in ~/*; do case "$f" in *App*) rm -rf "$f";; esac; done',
    'for f in ~/*; do [ -d "$f" ] || [[ -f $f && $f == *.txt ]] && mv "$f" /d/x; done',
    'for f in ~/*; do if [ -e "$f" ] || [[ -f $f && $f == *.txt ]]; then mv "$f" /d/x; fi; done',
    'for f in ~/*; do for g in a b; do [ -f "$f" ] || continue; done; mv "$f" /d/x; done',
    'for f in ~/*; do [[ -f $f ]] 2>/dev/null; mv "$f" /d/x; done',
    'for f in ~/*; do case "$f" in *App*) [[ $f == *App* ]] && mv "$f" /d/x;; esac; done',
    'for f in ~/AppData/Roaming/VantheaX/*; do [ -f "$f" ] && mv "$f" /d/x; done',
    "find ~/* -maxdepth 0 -exec mv {} /d/x \\;",
    "find ~/* -maxdepth 0 ! -type f -exec mv {} /d/x \\;",
    "find ~/AppData/Roaming/* -maxdepth 1 -type f -exec rm {} \\;",
    "find ~/* -type f -delete",
  ]) assert.equal(floor_reason(command, outside, "posix"), app_reason, command);
});

test("loose files of the home folder picked by a filter may be moved in PowerShell", () => {
  for (const filter of ["Where-Object { $_.Extension -eq '.zip' }", "where Extension -in '.zip', '.rar'", "? { -not $_.PSIsContainer }", "Where-Object { !$_.PSIsContainer -and $_.Length -gt 5 }"]) {
    assert.equal(floor_reason(String.raw`Get-ChildItem ~\* | ${filter} | Move-Item -Destination D:\zips`, outside), "", filter);
  }
  for (const filter of ["Where-Object { $_.PSIsContainer }", "Where-Object { $_.Extension -ne '.zip' }", "Where-Object { $_.Extension -eq '' }", "where { -not ($_.Extension -eq '.zip') }", "where { $_.Extension -eq '.zip' -or $_.PSIsContainer }"]) {
    assert.equal(floor_reason(String.raw`Get-ChildItem ~\* | ${filter} | Move-Item -Destination D:\zips`, outside), app_reason, filter);
  }
});

test("move and ren of cmd take only files with a wildcard, the PowerShell move takes folders", () => {
  for (const [command, scope] of [
    [String.raw`cmd /c "move %USERPROFILE%\*.* D:\backup"`, outside],
    [String.raw`cmd /c "move /y %USERPROFILE%\*.* %USERPROFILE%\Documents"`, outside],
    ['cmd /c "ren *.* *.bak"', place(home)],
  ] as const) assert.equal(floor_reason(command, scope), "", command);
  assert.equal(floor_reason(String.raw`cmd //c 'move %USERPROFILE%\*.* D:\backup'`, outside, "posix"), "");
  assert.equal(floor_reason(String.raw`move %USERPROFILE%\*.* D:\backup`, outside, "cmd"), "");
  for (const command of [
    String.raw`cmd /c "move %APPDATA%\VantheaX D:\backup"`,
    String.raw`cmd /c "move %APPDATA%\VantheaX\*.* D:\backup"`,
    String.raw`cmd /c "echo hi & powershell -c Move-Item ~\* D:\backup"`,
    String.raw`move ~\* D:\backup`,
    String.raw`mi ~\* D:\backup`,
  ]) assert.equal(floor_reason(command, outside), app_reason, command);
});

test("a bash wildcard does not reach a data folder whose name starts with a dot, PowerShell does", () => {
  const hidden: FloorScope = { app_roots: [String.raw`D:\proj\.vantheax`], project_root: String.raw`D:\proj`, cwd: String.raw`D:\proj` };
  for (const command of ["rm -rf *", "rm -rf ./*", "mv * ../old/", 'for f in *; do mv "$f" "x_$f"; done']) assert.equal(floor_reason(command, hidden, "posix"), "", command);
  for (const command of ["rm -rf .*", "rm -rf .v*", "rm -rf {*,.*}", "rm -rf .vantheax", "shopt -s dotglob; rm -rf *", "find -delete"]) assert.equal(floor_reason(command, hidden, "posix"), app_reason, command);
  assert.equal(floor_reason("Remove-Item * -Recurse", hidden), app_reason);
});
