import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bundle, install_dom } from "./dom-kit.ts";

let client: any;
let restore = () => {};
const reads: unknown[][] = [];
const roots = new Map<string, Promise<unknown>>();

const settled = async () => {
  for (let round = 0; round < 6; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const root_of = (project_path: string) => ({ path: project_path, name: project_path, kind: "project" });

const invoke = async (name: string, ...args: any[]) => {
  if (name === "files:root") return roots.get(args[0].project_path) ?? root_of(args[0].project_path);
  if (name === "files:list") return { path: "", entries: [], more: 0 };
  if (name === "files:read") reads.push(args);
  return undefined;
};

before(async () => {
  const dom = install_dom({ invoke, on: () => () => {}, send: () => {} });
  restore = dom.restore;
  client = await bundle(
    ['export { files_store, init_files, sync_files } from "./src/state/files.ts";', 'export { open_file_link } from "./src/state/file-links.ts";', 'export { open_chat, ui_store } from "./src/state/ui.ts";'],
    [],
  );
  client.init_files();
});

after(() => restore());

const active_file = (key: string) => client.files_store.get().views[key]?.active ?? null;

test("a link whose project root arrives after a chat switch opens nothing in the other project", async () => {
  let arrive: (root: unknown) => void = () => {};
  roots.set("D:/one", new Promise((resolve) => (arrive = resolve)));
  client.open_chat("c1", "D:/one");
  const opening = client.open_file_link("src/a.ts");
  client.open_chat("c2", "D:/two");
  arrive(root_of("D:/one"));
  await opening;
  await settled();
  assert.deepEqual(reads, []);
  assert.deepEqual([active_file("c1"), active_file("c2")], [null, null]);
});

test("a link opens in the chat it was clicked in", async () => {
  client.open_chat("c3", "D:/three");
  await client.open_file_link("src/b.ts");
  await settled();
  assert.equal(active_file("c3"), "src/b.ts");
});
