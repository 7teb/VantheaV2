import assert from "node:assert/strict";
import native_fs from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import { search_file } from "../electron/chats/files.ts";
import { chat_events, refs } from "../electron/chats/state.ts";
import { append_message, create_chat, flush_all_sync, flush_chat, get_chat, search_chats } from "../electron/chats/store.ts";
import { append_turn_pair } from "../electron/chats/turn-pair.ts";
import { save_attachment } from "../electron/media/files.ts";
import { assistant_message, boot_chats, chat_dirs_in, make_root, read_disk_chat, user_message } from "./fixtures/legacy/harness.ts";

let root = "";
const published: string[] = [];

beforeEach(async () => {
  root = await make_root("vx-tmp-turn-pair-");
  await boot_chats(root);
  published.length = 0;
  chat_events().appended = (_chat, message) => published.push(message.id);
});

afterEach(async () => {
  mock.restoreAll();
  flush_all_sync();
  await fs.rm(root, { force: true, recursive: true });
});

const file = () => save_attachment({ name: "source.txt", mime: "text/plain", bytes: Buffer.from("data") });

test("a new turn is on disk after one write, with the message and its answer in order", async () => {
  const chat = await create_chat("");
  const attachment = await file();
  const user = user_message("u1", "find my prompt", [attachment]);
  const assistant = assistant_message("a1", "", "streaming");
  const rename = mock.method(native_fs, "renameSync");
  await append_turn_pair(chat.id, user, assistant, false);
  assert.equal(rename.mock.calls.filter((call) => String(call.arguments[1]).endsWith(".vxc")).length, 1);
  assert.deepEqual((await read_disk_chat(root, chat.id)).messages, [user, assistant]);
  assert.deepEqual(published, ["u1", "a1"]);
  const stored = await get_chat(chat.id);
  assert.equal(stored?.updated_at, chat.updated_at);
  assert.equal(stored?.message_count, 2);
  assert.equal(refs.get(attachment.id), 1);
  await assert.rejects(append_turn_pair(chat.id, user, assistant), /already exists/);
  await flush_chat(chat.id);
  await boot_chats(root);
  assert.equal((await search_chats("find my prompt")).length, 1);
});

test("a failed write leaves nothing behind, so sending again stores the message once", async () => {
  const chat = await create_chat("");
  const attachment = await file();
  const target = path.join(chat_dirs_in(root).data_dir, `${chat.id}.vxc`);
  const rename = native_fs.renameSync;
  let failed = false;
  mock.method(native_fs, "renameSync", (from: native_fs.PathLike, to: native_fs.PathLike) => {
    if (!failed && String(to) === target) {
      failed = true;
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    }
    return rename(from, to);
  });
  await assert.rejects(append_turn_pair(chat.id, user_message("u1", "retry", [attachment]), assistant_message("a1", "", "streaming")), /disk full/);
  assert.deepEqual((await get_chat(chat.id))?.messages, []);
  assert.equal(refs.has(attachment.id), false);
  assert.deepEqual(published, []);
  await append_turn_pair(chat.id, user_message("u2", "retry", [attachment]), assistant_message("a2", "", "streaming"));
  assert.deepEqual((await read_disk_chat(root, chat.id)).messages.map((message: { id: string }) => message.id), ["u2", "a2"]);
  assert.equal(refs.get(attachment.id), 1);
});

const steered_chat = async () => {
  const { id } = await create_chat("");
  await append_message(id, user_message("u", "start"));
  const answer = assistant_message("a", "finish");
  answer.steps.unshift({ kind: "steer", id: "s1", round: 1, steer_id: "manual", text: "use the amber palette" }, { kind: "steer", id: "s2", round: 1, text: "internal note" });
  await append_message(id, answer);
  return id;
};

test("search finds what the user sent while the agent worked, but no internal notes, also after a restart", async () => {
  const id = await steered_chat();
  for (const restart of [false, true]) {
    if (restart) {
      await boot_chats(root);
    }
    assert.deepEqual((await search_chats("AMBER")).map((hit) => hit.chat_id), [id]);
    assert.deepEqual(await search_chats("internal note"), []);
  }
});

test("an older chat gets its search text refreshed when it is opened, once", async () => {
  const id = await steered_chat();
  await fs.writeFile(search_file(id), "start\nfinish");
  await boot_chats(root);
  assert.deepEqual(await search_chats("amber"), []);
  const rename = mock.method(native_fs, "renameSync");
  await get_chat(id);
  const refreshed = () => rename.mock.calls.filter((call) => String(call.arguments[1]) === search_file(id)).length;
  assert.equal(refreshed(), 1);
  await boot_chats(root);
  assert.equal((await search_chats("amber")).length, 1);
  await get_chat(id);
  assert.equal(refreshed(), 1);
});
