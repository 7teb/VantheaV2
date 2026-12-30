import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { after, test, type TestContext } from "node:test";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import type { Attachment } from "../shared/chat.ts";
import { save_auto_resume } from "../electron/chats/auto-resume.ts";
import { legacy_chat_file } from "../electron/chats/legacy/import.ts";
import { append_message, create_chat, delete_chat, flush_all_sync, fork_chat, get_chat, list_chats, search_chats, set_streaming, update_meta } from "../electron/chats/store.ts";
import { media_exists } from "../electron/media/files.ts";
import { boot_chats, chat_dirs_in, make_root, media_dirs_in, user_message } from "./fixtures/legacy/harness.ts";

const roots: string[] = [];

const new_root = async () => {
  const root = await make_root("vx-startup-recovery-");
  roots.push(root);
  return root;
};

after(() => {
  flush_all_sync();
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const listed = () => list_chats().map((chat) => chat.id).sort();

const copy_after_first_chat_file = async (t: TestContext, root: string) => {
  const crashed = await new_root();
  const rename = fs.renameSync.bind(fs);
  let taken = false;
  const mocked = t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
    rename(from, to);
    if (!taken && String(to).endsWith(".vxc")) {
      taken = true;
      fs.cpSync(path.join(root, "v2"), path.join(crashed, "v2"), { recursive: true, preserveTimestamps: true });
    }
  });
  return { crashed, stop: () => mocked.mock.restore(), taken: () => taken };
};

const legacy_home = (root: string, ids: string[]) => {
  const home = path.join(root, "legacy");
  const store = path.join(home, "chat-store");
  fs.mkdirSync(path.join(store, "data-v2"), { recursive: true });
  fs.writeFileSync(path.join(store, "index.json"), JSON.stringify({ chats: ids.map((id) => ({ id })) }));
  for (const id of ids) {
    fs.writeFileSync(legacy_chat_file(store, id), brotliCompressSync(Buffer.from(JSON.stringify({ id, title: `Title ${id}`, messages: [{ id: `user-${id}`, role: "user", content: `Text of ${id}` }] }))));
  }
  return home;
};

test("quitting while the chat index is still being read leaves it as it was", async (t) => {
  const root = await new_root();
  await boot_chats(root);
  const chat = await create_chat("");
  flush_all_sync();
  const before = fs.readFileSync(chat_dirs_in(root).index_file, "utf8");
  const read = fsp.readFile.bind(fsp);
  let after_quit = "";
  const mocked = t.mock.method(fsp, "readFile", async (...args: Parameters<typeof fsp.readFile>) => {
    if (args[0] === chat_dirs_in(root).index_file && !after_quit) {
      flush_all_sync();
      after_quit = fs.readFileSync(chat_dirs_in(root).index_file, "utf8");
    }
    return read(...args);
  });
  await boot_chats(root);
  mocked.mock.restore();
  assert.equal(after_quit, before);
  await boot_chats(root);
  assert.deepEqual(listed(), [chat.id]);
});

test("a legacy import cut off after its first chat brings in the rest at the next start and never again", async (t) => {
  const root = await new_root();
  const ids = ["legacy-a", "legacy-b", "legacy c with spaces", "legacy d with spaces"];
  const home = legacy_home(root, ids);
  const crash = await copy_after_first_chat_file(t, root);
  await boot_chats(root, home);
  crash.stop();
  assert.ok(crash.taken());
  const expected = listed();
  assert.equal(expected.length, ids.length);
  await boot_chats(crash.crashed, home);
  assert.deepEqual(listed(), expected);
  assert.equal((await search_chats("Text of legacy-a")).length, 1);
  await delete_chat("legacy-b");
  await boot_chats(crash.crashed, home);
  assert.deepEqual(listed(), expected.filter((id) => id !== "legacy-b"));
  fs.rmSync(chat_dirs_in(crash.crashed).index_file);
  await boot_chats(crash.crashed, home);
  assert.deepEqual(listed(), expected.filter((id) => id !== "legacy-b"));
});

test("a fork saved before a crash is listed again and keeps its attachments when the original goes", async (t) => {
  const root = await new_root();
  await boot_chats(root);
  const chat = await create_chat("");
  const attachment: Attachment = { id: "att_shared_0001.txt", kind: "file", name: "notes.txt", mime: "text/plain", size: 5, vision_note: null };
  fs.writeFileSync(path.join(media_dirs_in(root).attachments, attachment.id), "notes");
  await append_message(chat.id, user_message("u1", "Look at this", [attachment]));
  const crash = await copy_after_first_chat_file(t, root);
  const fork = await fork_chat(chat.id, "u1");
  crash.stop();
  assert.ok(crash.taken());
  for (let start = 0; start < 2; start += 1) {
    await boot_chats(crash.crashed);
    assert.deepEqual(listed(), [chat.id, fork.id].sort());
  }
  await delete_chat(chat.id);
  assert.deepEqual(listed(), [fork.id]);
  assert.equal(await media_exists("attachment", attachment.id), true);
  assert.equal((await get_chat(fork.id))?.messages[0]?.id, "u1");
  await delete_chat(fork.id);
  assert.equal(await media_exists("attachment", attachment.id), false);
});

test("a chat file left over from a deleted chat stays out of the list after an unclean exit", async () => {
  const root = await new_root();
  await boot_chats(root);
  const gone = await create_chat("");
  const file = path.join(chat_dirs_in(root).data_dir, `${gone.id}.vxc`);
  const left_over = fs.readFileSync(file);
  assert.equal(JSON.parse(brotliDecompressSync(left_over).toString("utf8")).id, gone.id);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const kept = await create_chat("");
  await delete_chat(gone.id);
  fs.writeFileSync(file, left_over);
  await boot_chats(root);
  assert.deepEqual(listed(), [kept.id]);
  const index = JSON.parse(fs.readFileSync(chat_dirs_in(root).index_file, "utf8")) as Record<string, unknown>;
  delete index.saved_at;
  fs.writeFileSync(chat_dirs_in(root).index_file, JSON.stringify(index));
  await boot_chats(root);
  assert.deepEqual(listed(), [kept.id]);
  assert.deepEqual(fs.readFileSync(file), left_over);
});

test("a resume time saved late announces the chat as it is by then, and not at all once it is deleted", async () => {
  const root = await new_root();
  const env = await boot_chats(root);
  const chat = await create_chat("");
  set_streaming(chat.id, true);
  const saving = save_auto_resume(chat.id, { message_id: "m1", at: "2026-12-30T10:00:00.000Z" });
  set_streaming(chat.id, false);
  const renaming = update_meta(chat.id, { title: "Newer title" });
  await Promise.all([saving, renaming]);
  const last = env.changed.at(-1);
  assert.deepEqual([last?.streaming, last?.title, last?.auto_resume?.message_id], [false, "Newer title", "m1"]);
  assert.equal(env.changed.filter((meta) => meta.auto_resume && meta.streaming).length, 0);
  const late = save_auto_resume(chat.id, null);
  const removing = delete_chat(chat.id);
  const at = () => env.changed.length;
  await removing;
  const after_removal = at();
  await late;
  assert.deepEqual(env.removed, [chat.id]);
  assert.equal(at(), after_removal);
});
