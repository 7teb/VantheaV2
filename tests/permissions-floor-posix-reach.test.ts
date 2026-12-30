import assert from "node:assert/strict";
import { test } from "node:test";
import { floor_reason, type FloorScope } from "../electron/permissions/floor.ts";
import { app_reason, app_write_reason, system_delete_reason } from "../electron/permissions/floor-shared.ts";

const home = String.raw`C:\Users\floor-user`;
const app_root = home + String.raw`\AppData\Roaming\VantheaX`;

Object.assign(process.env, { USERPROFILE: home, APPDATA: home + String.raw`\AppData\Roaming` });

const scope: FloorScope = { app_roots: [app_root], project_root: String.raw`D:\project`, cwd: String.raw`D:\project` };
const workspace = app_root + String.raw`\v2\workspaces\chat1`;
const in_workspace: FloorScope = { app_roots: [app_root], project_root: workspace, cwd: workspace };

const system_routes = [
  "rm -rf /c/Win*",
  "rm -rf C:/Win*",
  'rm -rf "/c/Win"*',
  "rm -rf /c/Program*",
  "rm -rf /c/{Windows,Users}",
  "rm -rf {/d/old,/c/Windows}",
  "rm -rf /c/{a,{b,Win}dows}",
  "find /c/Win* -delete",
  "ls /c/Win* | xargs rm",
  'for d in /c/Windows /c/Users; do rm -rf "$d"; done',
  'for d in /d/old /c/Win*; do rm -rf "$d"; done',
  'for d in Windows Users; do rm -rf "/c/$d"; done',
  "for d in /d/old /c/Windows\ndo\n  rm -rf \"${d}\"/*\ndone",
  'for d in /c /d; do target="$d/Windows"; rm -rf "$target"; done',
  'for d in /d/old /c/Windows/Temp; do cd "$d" && rm -rf *; done',
  'for a in x y; do for b in /c/Windows /d/old; do rm -rf "$b/$a"; done; done',
  'cd /d; for f in *; do rm -rf "$f"; done',
  "cd /d; rm -rf {*,x}",
  "cd -P /c/Windows; rm -rf *",
  "cd -- /c/Windows; rm -rf *",
  "cd -L -- /c/Windows && rm -rf *",
  "pushd -- /c/Windows && rm -rf *",
  "cd /c/Windows; cd /d/old; cd -; rm -rf *",
  "cd /c/Windows && find -delete",
  "cd /c/Windows && find -name '*.dll' -delete",
  "cd /c/Windows && find -type f -exec rm {} +",
];

test("system folders reached by wildcard, braces, a loop, cd options or a find without a start folder are blocked in bash", () => {
  for (const command of system_routes) assert.equal(floor_reason(command, scope, "posix"), system_delete_reason, command);
});

test("the app folder is protected through the same bash routes", () => {
  for (const command of [
    'for d in "$APPDATA/VantheaX" /d/old; do rm -rf "$d"; done',
    'rm -rf "$APPDATA"/{VantheaX,npm}',
    "cd ~ && find -delete",
    'mv "$APPDATA"/VantheaX{,.bak}',
  ]) assert.equal(floor_reason(command, scope, "posix"), app_reason, command);
  const guarded = { ...scope, guard_writes: true };
  assert.equal(floor_reason('for f in "$APPDATA/VantheaX/v2/settings.json"; do echo x > "$f"; done', guarded, "posix"), app_write_reason);
});

test("ordinary bash loops, braces, wildcards and finds still pass", () => {
  for (const command of [
    "rm -rf {dist,build,coverage}",
    "rm -rf packages/{a,b}/{dist,node_modules}",
    "rm -rf app/[slug]",
    "rm -rf /c/work* /c/temp/* /c/tmp{1,2}",
    "rm -rf /c/w*",
    "rm -rf '/c/Win*'",
    'for d in dist build; do rm -rf "$d"; done',
    'for d in packages/*; do rm -rf "$d/dist"; done',
    'for f in $(git ls-files -o); do rm "$f"; done',
    'for d in /c/Windows /c/Users; do ls "$d"; done',
    "for d in a b; do (cd \"$d\" && rm -rf dist/*); done",
    "cd -P web; rm -rf *",
    "cd -- web && rm -rf dist",
    "cd ~ && rm -rf code/old",
    'cd /d; for f in *.tmp; do rm "$f"; done',
    "cd /d; rm -f {*.tmp,*.log}",
    "find -name '*.tmp' -delete",
    "find packages/* -name dist -exec rm -rf {} +",
    "find /c/Win* -name '*.log'",
    "git commit -m 'rm -rf /c/{Windows,Users}'",
  ]) assert.equal(floor_reason(command, scope, "posix"), "", command);
  assert.equal(floor_reason("find -name '*.tmp' -delete", in_workspace, "posix"), "");
  assert.equal(floor_reason("cd ~ && find -maxdepth 1 -name '*.log' -delete", scope, "posix"), "");
});

test("a cmd command in bash is checked against the folder bash has changed to", () => {
  for (const command of [
    "cd /c && cmd //c 'rd /s /q Windows'",
    "cd /c/Windows && cmd //c 'del /s /q *'",
    "cd /c/Windows && cmd /c rd /s /q .",
    "cd /d/old; cd /c/Windows/System32; cmd //c 'del /q drivers'",
  ]) assert.equal(floor_reason(command, scope, "posix"), system_delete_reason, command);
  assert.equal(floor_reason("cd ~/AppData && cmd //c 'rd /s /q Roaming'", scope, "posix"), app_reason);
  for (const command of [
    "cd web && cmd //c 'rd /s /q dist'",
    "cd /c/Windows && ls; cd /d/project; cmd //c 'del /q *.obj'",
    "pushd /c/Windows; ls; popd; cmd //c 'del /q *.obj'",
    "cd /c/Windows && ls && cd - && cmd //c 'del /q *.obj'",
    "(cd /c/Windows; ls); cmd //c 'del /q *.obj'",
    "cd /d/old && cmd //c 'rd /s /q out'",
  ]) assert.equal(floor_reason(command, scope, "posix"), "", command);
});

test("long bash commands with loops and braces are checked quickly", () => {
  const names = Array.from({ length: 2000 }, (_, index) => `pkg${index}`);
  const started = performance.now();
  assert.equal(floor_reason(`for d in ${names.join(" ")}; do rm -rf "$d"; done`, scope, "posix"), "");
  assert.equal(floor_reason(`rm -rf {${names.join(",")}}`, scope, "posix"), "");
  assert.equal(floor_reason(`rm -rf {${names.join(",")},/c/Windows}`, scope, "posix"), system_delete_reason);
  assert.equal(floor_reason(`rm -rf ${"{a,b}".repeat(40)}`, scope, "posix"), "");
  assert.equal(floor_reason(`rm -rf ${"{".repeat(20000)}`, scope, "posix"), "");
  assert.equal(floor_reason(`${["a", "b", "c"].map((name) => `for ${name} in ${names.join(" ")}; do`).join(" ")} rm -rf "$a/$b/$c"; done; done; done`, scope, "posix"), "");
  assert.equal(floor_reason(`for f in *; do\n${names.map((name) => `[ -f "$f" ] || continue\n[[ $f == *${name}* ]] && rm -rf "$f"`).join("\n")}\ndone`, scope, "posix"), "");
  assert.ok(performance.now() - started < 5000, `took ${Math.round(performance.now() - started)} ms`);
});

test("a loop over the folders of a drive may delete named subfolders and files, never the folders or everything in them", () => {
  for (const command of [
    'for d in ../*/; do rm -rf "$d/node_modules"; done',
    'for d in /d/*/; do rm -rf "$d/node_modules"; done',
    'for d in /d/*/node_modules; do rm -rf "$d"; done',
    'for d in /d/*/; do (cd "$d" && rm -rf dist); done',
    'for d in /d/*/; do cd "$d" && rm -rf dist/* ./*.log; done',
    'for f in /d/*/*.tmp; do rm -f "$f"; done',
    'for d in ../*; do [ -d "$d/node_modules" ] && rm -rf "$d/node_modules"; done',
    'cd /d && for d in *; do [ -f "$d/package.json" ] && rm -rf "$d/node_modules"; done',
    'for d in ../*/; do rm -rf "$d/windows/flutter/ephemeral"; done',
    'for d in ../*/; do cd "$d"; cmd //c "rd /s /q dist"; done',
    'for d in ../*/; do find "$d" -name node_modules -prune -exec rm -rf {} +; done',
    'for d in ../*/; do find "$d" -type d \\( -name bin -o -name obj \\) -exec rm -rf {} +; done',
    'for d in ../*/; do (cd "$d" && find . -name "*.o" -delete); done',
    'for d in ../*/; do find "$d" -name "*.orig" | xargs rm -f; done',
  ]) assert.equal(floor_reason(command, scope, "posix"), "", command);
  for (const command of [
    'for d in /d/*; do rm -rf "$d"; done',
    'for d in /d/*; do rm -rf "$d"/*; done',
    'for d in /c/*/; do cd "$d" && rm -rf *; done',
    'for d in /c/*/; do rm -rf "$d/System32"; done',
    'for d in /c/*/; do rm -rf "$d"/S*; done',
    'for d in /d/* /c/Windows; do cd "$d" && rm -rf Temp; done',
    'for d in /c/Windows /d/old; do find "$d" -name "*.log" -delete; done',
    'for d in /c/*; do find "$d" -delete; done',
    'for d in /c/*; do find "$d" -name "*.dll" -delete; done',
    'for d in /c/*; do find "$d" ! -name keep -delete; done',
    'for d in /c/*; do find "$d" ! \\( -name keep \\) -delete; done',
    'for d in /c/*; do find "$d" -name x -o -type f -delete; done',
    'for d in /c/*; do find "$d" -delete -name x; done',
    'for d in /c /d; do find "$d" -name "*.dll" -delete; done',
  ]) assert.equal(floor_reason(command, scope, "posix"), system_delete_reason, command);
});
