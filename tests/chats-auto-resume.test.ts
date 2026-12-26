import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { after, test } from "node:test";
import { save_auto_resume } from "../electron/chats/auto-resume.ts";
import { append_message, chat_meta, create_chat, delete_chat, flush_all_sync, fork_chat, update_meta } from "../electron/chats/store.ts";
import { boot_chats, make_root, user_message } from "./fixtures/legacy/harness.ts";

let root = "";

after(async () => {
  flush_all_sync();
  await fs.rm(root, { recursive: true, force: true });
});

const entry = { message_id: "a1", at: "2026-12-23T17:50:00.000Z" };

test("a pending resume survives a restart and other changes to the chat, and is not copied into a fork", async () => {
  root = await make_root("vx-chats-auto-resume-");
  await boot_chats(root);
  const chat = await create_chat("");
  await append_message(chat.id, user_message("u1", "build it"));
  await save_auto_resume(chat.id, entry);
  await update_meta(chat.id, { title: "Ship" });
  assert.equal((await fork_chat(chat.id, "u1")).auto_resume, undefined);
  flush_all_sync();
  await boot_chats(root);
  assert.deepEqual(chat_meta(chat.id)?.auto_resume, entry);
  await save_auto_resume(chat.id, null);
  assert.equal(chat_meta(chat.id)?.auto_resume, undefined);
  await delete_chat(chat.id);
  await save_auto_resume(chat.id, entry);
  assert.equal(chat_meta(chat.id), null);
});
