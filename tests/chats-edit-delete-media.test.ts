import assert from "node:assert/strict";
import native_fs from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { after, before, mock, test } from "node:test";
import { build, type Plugin } from "esbuild";
import { assistant_message, chat_dirs_in, make_root, media_dirs_in, user_message } from "./fixtures/legacy/harness.ts";

let main: any;
let root = "";
let deliveries: any[] = [];
const emitted: any[] = [];
const stubs: Record<string, string> = {
  electron: 'export const app={getAppPath:()=>process.cwd(),getPath:()=>process.cwd()};export const ipcMain={handle(){},on(){}};export const Menu={};export const BrowserWindow=class{};export const shell={};export const nativeImage={};',
  drive: 'export const drive=async()=>{};',
  ipc: 'export const emit=(name,payload)=>globalThis.edit_review_emitted.push({name,payload});export const emit_to=emit;export const handle=()=>{};export const handle_client=()=>{};export const listen=()=>{};export const listen_client=()=>{};',
};
const plugin: Plugin = { name: "independent-edit-media", setup(api) {
  api.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "review-stub" }));
  api.onResolve({ filter: /[\\/]drive\.ts$/ }, () => ({ path: "drive", namespace: "review-stub" }));
  api.onResolve({ filter: /[\\/]ipc[\\/]handle\.ts$/ }, () => ({ path: "ipc", namespace: "review-stub" }));
  api.onLoad({ filter: /.*/, namespace: "review-stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
} };

before(async () => {
  root = await make_root("vx-independent-edit-media-");
  Reflect.set(globalThis, "edit_review_emitted", emitted);
  const built = await build({ stdin: { contents: [
    'export {compact_turn,edit_turn,stop_turn} from "./electron/turn/run.ts";',
    'export {append_message,create_chat,fork_chat,flush_all_sync,flush_chat,get_chat,delete_chat,init_chats,update_message,update_meta} from "./electron/chats/store.ts";',
    'export {set_storage_root} from "./electron/storage/paths.ts";',
    'export {init_media} from "./electron/media/files.ts";',
    'export {refs} from "./electron/chats/state.ts";',
    'export {begin_load,finish_load,receive,empty_chat_view} from "./src/state/chat-view-reduce.ts";',
  ].join("\n"), resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", write: false, plugins: [plugin], logLevel: "silent" });
  const bundle = path.join(root, "review.mjs");
  await fs.writeFile(bundle, built.outputFiles[0].contents);
  main = await import(pathToFileURL(bundle).href);
  main.set_storage_root(root);
  const media = media_dirs_in(root);
  await fs.mkdir(media.attachments, { recursive: true });
  await fs.mkdir(media.images, { recursive: true });
  main.init_media(media);
  await main.init_chats({ dirs: chat_dirs_in(root), legacy_root: path.join(root, "absent"), events: {
    changed: () => {}, removed: () => {}, questions: () => {},
    appended: (chat_id: string, message: unknown) => deliveries.push({ kind: "appended", chat_id, message }),
    truncated: (chat_id: string, message_id: string) => deliveries.push({ kind: "truncated", chat_id, message_id }),
  } });
});
after(async () => { mock.restoreAll(); main?.flush_all_sync(); if (root) await fs.rm(root, { recursive: true, force: true }); Reflect.deleteProperty(globalThis, "edit_review_emitted"); });

const disk = async (id: string) => JSON.parse(brotliDecompressSync(await fs.readFile(path.join(chat_dirs_in(root).data_dir, `${id}.vxc`))).toString());
const exists = (file: string) => fs.access(file).then(() => true, () => false);
const seed = async () => {
  const chat = await main.create_chat("");
  const stamp = chat.id.slice(0, 8);
  const attachment = (name: string) => ({ id: `img_${stamp}_${name}.png`, kind: "image" as const, name, mime: "image/png", size: 1, width: 20, height: 10, vision_note: null, model: { id: `img_${stamp}_${name}copy.jpg`, width: 20, height: 10 } });
  const first = attachment("first");
  const second = attachment("second");
  const ids = [first.id, first.model.id, second.id, second.model.id];
  for (const id of ids) await fs.writeFile(path.join(media_dirs_in(root).attachments, id), "fixture");
  for (const message of [user_message("u1", "first", [first]), assistant_message("a1", "answer first"), user_message("u2", "second", [second]), assistant_message("a2", "answer second")]) await main.append_message(chat.id, message);
  await main.update_meta(chat.id, { choice: { model: "deepseek/deepseek-v4.1-flash-1214", effort: "", pro: false }, archived: true });
  await main.flush_chat(chat.id);
  deliveries = [];
  emitted.length = 0;
  return { chat, first, second, ids };
};


test("old media is released only after the canonical file contains the edited history", async () => {
  const fixture = await seed();
  const unlink = fs.unlink;
  let checked = 0;
  const observe = mock.method(fs, "unlink", async (file: Parameters<typeof fs.unlink>[0]) => {
    if ([fixture.second.id, fixture.second.model.id].includes(path.basename(String(file)))) {
      const stored = await disk(fixture.chat.id);
      assert.equal(stored.messages[0].text, "replacement");
      assert.equal(stored.messages.length, 2);
      checked++;
    }
    return unlink(file);
  });
  try {
    await main.edit_turn(fixture.chat.id, "u1", "replacement");
    assert.equal(checked, 2);
  } finally { observe.mock.restore(); main.stop_turn(fixture.chat.id); }
});

test("deleting a chat during its atomic edit never releases its fork's remaining media", async () => {
  const fixture = await seed();
  const fork = await main.fork_chat(fixture.chat.id, "a2");
  const file = path.join(chat_dirs_in(root).data_dir, `${fixture.chat.id}.vxc`);
  let entered: () => void = () => {};
  let resume: () => void = () => {};
  const reached = new Promise<void>((resolve) => { entered = resolve; });
  const released = new Promise<void>((resolve) => { resume = resolve; });
  let paused = false;
  const write = fs.writeFile;
  const gate = mock.method(fs, "writeFile", async (target: Parameters<typeof fs.writeFile>[0], ...args: unknown[]) => {
    await Reflect.apply(write, fs, [target, ...args]);
    if (!paused && String(target).startsWith(file + ".") && String(target).endsWith(".tmp")) { paused = true; entered(); await released; }
  });
  try {
    const editing = main.edit_turn(fixture.chat.id, "u1", "replacement");
    await reached;
    const deleting = main.delete_chat(fixture.chat.id);
    await new Promise((resolve) => setImmediate(resolve));
    resume();
    await Promise.all([editing, deleting]);
    assert.equal(await main.get_chat(fixture.chat.id), null);
    assert.equal((await main.get_chat(fork.id)).messages.length, 4);
    for (const id of fixture.ids) {
      assert.equal(await exists(path.join(media_dirs_in(root).attachments, id)), true, id);
      assert.equal(main.refs.get(id), 1, id);
    }
  } finally { resume(); gate.mock.restore(); main.stop_turn(fixture.chat.id); }
});

test("refusing a manual compaction launch leaves no streaming placeholder for the next turn", async () => {
  const { chat } = await seed();
  const rename = native_fs.renameSync;
  const fault = mock.method(native_fs, "renameSync", (from: native_fs.PathLike, to: native_fs.PathLike) => {
    if (String(to).endsWith(`${chat.id}.vxc`)) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    rename(from, to);
  });
  try {
    await assert.rejects(main.compact_turn(chat.id), /disk full/);
  } finally {
    fault.mock.restore();
  }
  assert.deepEqual(deliveries, []);
  assert.equal((await disk(chat.id)).messages.length, 4);
  assert.equal((await main.get_chat(chat.id)).messages.length, 4);
  await main.append_message(chat.id, user_message("u3", "again"));
  await main.append_message(chat.id, assistant_message("a3", "done"));
  assert.equal((await disk(chat.id)).messages.length, 6);
  assert.equal((await main.fork_chat(chat.id, "a3")).message_count, 6);
});
