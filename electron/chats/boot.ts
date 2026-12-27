import fs from "node:fs/promises";
import type { Chat } from "../../shared/chat.ts";
import { as_record } from "../storage/coerce.ts";
import { keep_corrupt, read_json } from "../storage/json-file.ts";
import { chat_id_pattern, load_index, read_chat_file } from "./files.ts";
import { import_legacy_chats } from "./legacy/import.ts";
import { persist_index, write_chat_direct } from "./persist.ts";
import { attachment_ids, change_refs } from "./refs.ts";
import { metas, refs, type ChatDirs } from "./state.ts";

const adopt_chat = async (chat: Chat) => {
  const { summary, messages, questions, ...meta } = chat;
  metas.set(meta.id, { ...meta, streaming: false });
  change_refs(new Set(), attachment_ids(messages));
  await write_chat_direct(meta, { summary, messages, questions });
};

const rebuild_index = async (dirs: ChatDirs) => {
  let rebuilt = 0;
  let present = false;
  for (const entry of await fs.readdir(dirs.data_dir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const name = entry.name;
    const chat_id = name.toLowerCase().endsWith(".vxc") ? name.slice(0, -".vxc".length) : "";
    if (!chat_id_pattern.test(chat_id)) {
      continue;
    }
    present = true;
    try {
      const stored = await read_chat_file(chat_id);
      if (!stored) {
        continue;
      }
      metas.set(chat_id, { ...stored.meta, message_count: stored.body.messages.length });
      change_refs(new Set(), attachment_ids(stored.body.messages));
      rebuilt += 1;
    } catch (error) {
      console.error(`[chats] chat file ${name} could not be read while rebuilding the index:`, error);
    }
  }
  console.info(`[chats] rebuilt the chat index from ${rebuilt} chat files`);
  return present;
};

const read_batch = 8;

const check_index = async (dirs: ChatDirs) => {
  const present = new Set(await fs.readdir(dirs.data_dir));
  const counted = new Map<string, number>();
  let unreadable = 0;
  const check_chat = async (chat_id: string) => {
    if (!present.has(`${chat_id}.vxc`)) {
      console.error(`[chats] dropping chat ${chat_id} from the index after an unclean exit, it has no chat file`);
      metas.delete(chat_id);
      return;
    }
    const stored = await read_chat_file(chat_id).catch((error: unknown) => {
      console.error(`[chats] chat ${chat_id} could not be read while checking the index:`, error);
      return null;
    });
    const meta = metas.get(chat_id);
    if (!stored || !meta) {
      unreadable += 1;
      return;
    }
    metas.set(chat_id, { ...meta, message_count: stored.body.messages.length });
    for (const id of attachment_ids(stored.body.messages)) {
      counted.set(id, (counted.get(id) ?? 0) + 1);
    }
  };
  const ids = [...metas.keys()];
  for (let at = 0; at < ids.length; at += read_batch) {
    await Promise.all(ids.slice(at, at + read_batch).map(check_chat));
  }
  if (!unreadable) {
    refs.clear();
  }
  for (const [id, count] of counted) {
    refs.set(id, Math.max(refs.get(id) ?? 0, count));
  }
  console.info(`[chats] checked ${ids.length} chats against their files after an unclean exit`);
};

export const load_chat_index = async (dirs: ChatDirs, legacy_root: string) => {
  await fs.mkdir(dirs.data_dir, { recursive: true });
  await fs.mkdir(dirs.search_dir, { recursive: true });
  const stored = await read_json(dirs.index_file);
  if (stored.status === "ok" && Array.isArray(as_record(stored.value).chats)) {
    const { clean } = load_index(stored.value);
    if (!clean) {
      await check_index(dirs);
    }
    await persist_index().catch((error: unknown) => console.error("[chats] marking the chat index as in use failed:", error));
    return;
  }
  if (stored.status !== "missing") {
    const reason = stored.status === "corrupt" ? stored.error : "missing or invalid chat list";
    console.error(`[chats] invalid index ${dirs.index_file} (${reason}), keeping a copy at ${await keep_corrupt(dirs.index_file)}`);
    await rebuild_index(dirs);
  } else {
    if (!(await rebuild_index(dirs))) {
      await import_legacy_chats(legacy_root, adopt_chat);
    }
  }
  await persist_index();
};
