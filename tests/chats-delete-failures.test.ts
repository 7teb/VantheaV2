import assert from "node:assert/strict";
import native_fs from "node:fs";
import fs from "node:fs/promises";
import { afterEach, beforeEach, mock, test } from "node:test";
import { chat_file, search_file } from "../electron/chats/files.ts";
import { refs } from "../electron/chats/state.ts";
import { append_message, chat_meta, create_chat, delete_all_chats, delete_chat, flush_all_sync, flush_chat, get_chat, on_chat_removed, update_message, update_meta } from "../electron/chats/store.ts";
import { media_exists, save_attachment } from "../electron/media/files.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { assistant_message, boot_chats, chat_dirs_in, make_root, read_disk_chat, user_message } from "./fixtures/legacy/harness.ts";

let root = "";
let index = "";
let removed: string[];
const cleaned: string[] = [];
let unsubscribe: () => void;

beforeEach(async () => {
  root = await make_root("vx-delete-failures-");
  index = chat_dirs_in(root).index_file;
  removed = (await boot_chats(root)).removed;
  cleaned.length = 0;
  unsubscribe = on_chat_removed((id) => cleaned.push(id));
});

afterEach(async () => {
  mock.restoreAll();
  unsubscribe();
  flush_all_sync();
  await writes_settled(index);
  await fs.rm(root, { force: true, recursive: true });
});

const seed = async () => {
  const { id } = await create_chat("");
  const file = await save_attachment({ name: "file.txt", mime: "text/plain", bytes: Buffer.from("keep") });
  await append_message(id, user_message("u", "see file", [file]));
  await append_message(id, assistant_message("a", "draft", "streaming"));
  return { id, file };
};

const lock = (target: string) => {
  const remove = fs.rm;
  return mock.method(fs, "rm", async (file: native_fs.PathLike, options?: native_fs.RmOptions) => {
    if (file === target) throw Object.assign(new Error("file locked"), { code: "EBUSY" });
    return remove(file, options);
  });
};

test("all callers see refusal and can retry deleting the same chat with its attachment", async () => {
  const { id, file } = await seed();
  const busy = lock(chat_file(id));
  const outcomes = await Promise.allSettled([delete_chat(id), delete_chat(id)]);
  busy.mock.restore();
  assert.deepEqual(outcomes.map((item) => item.status), ["rejected", "rejected"]);
  assert.ok(chat_meta(id));
  assert.equal(refs.get(file.id), 1);
  assert.equal(await media_exists("attachment", file.id), true);
  assert.deepEqual(removed, []);
  assert.deepEqual(cleaned, []);
  await delete_chat(id);
  await assert.rejects(fs.access(chat_file(id)), { code: "ENOENT" });
  assert.equal(await media_exists("attachment", file.id), false);
  assert.deepEqual(removed, [id]);
  assert.deepEqual(cleaned, [id]);
});

test("dirty output survives a refused deletion and synchronous shutdown", async () => {
  const { id } = await seed();
  const busy = lock(chat_file(id));
  update_message(id, "a", () => assistant_message("a", "final"));
  await assert.rejects(delete_chat(id), /file locked/);
  busy.mock.restore();
  flush_all_sync();
  await boot_chats(root);
  assert.equal((await read_disk_chat(root, id)).messages[1].steps[0].text, "final");
  assert.equal((await get_chat(id))?.message_count, 2);
});

for (const stage of ["search", "index"]) {
  test(`a failed ${stage} cleanup still retires a deleted chat exactly once`, async () => {
    const { id, file } = await seed();
    if (stage === "search") {
      lock(search_file(id));
    } else {
      const rename = native_fs.renameSync;
      mock.method(native_fs, "renameSync", (from: native_fs.PathLike, to: native_fs.PathLike) => {
        if (to === index) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
        rename(from, to);
      });
    }
    await assert.rejects(delete_chat(id), /file locked|disk full/);
    mock.restoreAll();
    await delete_chat(id);
    await flush_chat(id);
    await assert.rejects(fs.access(chat_file(id)), { code: "ENOENT" });
    assert.deepEqual(removed, [id]);
    assert.deepEqual(cleaned, [id]);
    assert.equal(await media_exists("attachment", file.id), false);
    flush_all_sync();
    await boot_chats(root);
    assert.equal(chat_meta(id), null);
  });
}

test("a delayed rename cannot return metadata for an already retired chat", async () => {
  const { id } = await create_chat("");
  const write = fs.writeFile;
  const remove = fs.rm;
  let entered: () => void;
  let deleted: () => void;
  let resume: () => void;
  const waiting = new Promise<void>((resolve) => { entered = resolve; });
  const retired = new Promise<void>((resolve) => { deleted = resolve; });
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  mock.method(fs, "writeFile", async (...args: Parameters<typeof fs.writeFile>) => {
    if (String(args[0]).startsWith(index + ".")) {
      entered();
      await gate;
    }
    return write(...args);
  });
  mock.method(fs, "rm", async (file: native_fs.PathLike, options?: native_fs.RmOptions) => {
    if (file === search_file(id)) deleted();
    await remove(file, options);
  });
  const rename = update_meta(id, { title: "late" });
  await waiting;
  const deletion = delete_all_chats();
  await retired;
  resume!();
  const [result, cleanup] = await Promise.allSettled([rename, deletion]);
  assert.equal(cleanup.status, "fulfilled");
  assert.deepEqual(removed, [id]);
  assert.equal(result.status, "rejected");
});
