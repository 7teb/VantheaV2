import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { file_language, language_name } from "../src/components/code-language.ts";
import { tree_rows, type DirLoad } from "../src/state/files-tree.ts";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const names = ["constructor", "toString", "__proto__", "hasOwnProperty"];
const waiting: (() => void)[] = [];
let client: any;
let restore = () => {};

before(async () => {
  restore = install_dom({
    invoke: async (name, ...args) => {
      if (name === "files:root") return { path: "D:/project", name: "project", kind: "project" };
      if (name !== "files:list") return undefined;
      if (args[1] === "") return { entries: names.map((entry) => ({ name: entry, path: entry, kind: "dir" })), more: 0 };
      await new Promise<void>((resolve) => waiting.push(resolve));
      return { entries: [], more: 0 };
    },
    on: () => () => {},
    send: () => {},
  }).restore;
  client = await bundle([
    'export { files_store, init_files, shown_view, sync_files, toggle_dir } from "./src/state/files.ts";',
    'export { tree_rows } from "./src/state/files-tree.ts";',
    'export { ui_store } from "./src/state/ui.ts";',
    'export { highlight_code } from "./src/components/markdown-highlight.ts";',
  ], [stub_components("none", {})]);
  client.init_files();
});

after(() => restore());

test("a folder named like an object member shows its loading row until the listing arrives", async () => {
  client.ui_store.update((state: object) => ({ ...state, active_chat_id: "c1", project_path: "D:/project" }));
  await client.sync_files();
  await new Promise((resolve) => setImmediate(resolve));
  const rows = () => {
    const view = client.shown_view(client.files_store.get());
    return client.tree_rows(view.dirs, view.expanded).filter((row: { kind: string }) => row.kind === "loading").map((row: { path: string }) => row.path);
  };
  for (const name of names) {
    client.toggle_dir(name);
    assert.deepEqual(rows(), [name]);
    assert.equal(Object.hasOwn(client.shown_view(client.files_store.get()).dirs, name), true);
    waiting.shift()?.();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(rows(), []);
  }
});

test("an expanded folder without a listing yet is a loading row even when its name is an object member", () => {
  const dirs: Record<string, DirLoad> = { "": { status: "ready", entries: [{ name: "constructor", path: "constructor", kind: "dir" }], more: 0 } };
  assert.deepEqual(tree_rows(dirs, ["constructor"])[1], { kind: "loading", path: "constructor", depth: 1 });
});

test("a language label or extension named like an object member is an unknown language, not an error", () => {
  for (const name of names) {
    assert.equal(language_name(name), name.toLowerCase());
    assert.equal(file_language(`src/file.${name}`), name.toLowerCase());
    assert.equal(client.highlight_code("const a = 1;", language_name(name)), null);
  }
});
