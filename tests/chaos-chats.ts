import assert from "node:assert/strict";
import path from "node:path";
import { copy_files, drain_disk, has_file, pass_time, run_one_job, seeded, set_faults, settle_microtasks, start_disk, stop_disk, use_files, type Random } from "./chaos-disk.ts";
import type { Attachment, Chat, Message } from "../shared/chat.ts";
import { replace_tail } from "../electron/chats/edit.ts";
import { attachment_ids } from "../electron/chats/refs.ts";
import { refs } from "../electron/chats/state.ts";
import { create_chat, delete_chat, flush_all_sync, flush_chat, fork_chat, get_chat, init_chats, list_chats, search_chats, set_streaming, set_summary, update_message, update_meta } from "../electron/chats/store.ts";
import { append_turn_pair } from "../electron/chats/turn-pair.ts";
import { init_media, save_attachment } from "../electron/media/files.ts";
import { sweep_attachments } from "../electron/media/sweep.ts";
import { flush_pending_sync } from "../electron/storage/json-file.ts";
import { assistant_message, chat_dirs_in, media_dirs_in, user_message } from "./fixtures/legacy/harness.ts";

type Entry = { id: string; texts: string[]; durable: number; files: string[] };

type Expected = {
  id: string;
  messages: Entry[];
  pending: Entry[] | null;
  titles: string[];
  durable_title: number;
  summary: string;
  pending_summary: string | null;
  busy: boolean;
  streaming: boolean;
  deleting: boolean;
  gone: boolean;
  searchable: boolean;
};

const root = path.resolve("chaos-disk");

const choice = { model: "deepseek/deepseek-v4-flash", effort: "high", pro: false };

const last_text = (entry: Entry) => entry.texts.at(-1) ?? "";

const text_of = (message: Message) => (message.role === "user" ? message.text : message.steps.map((step) => (step.kind === "text" ? step.text : "")).join(""));

const copy_entry = (entry: Entry): Entry => ({ ...entry, texts: [last_text(entry)], durable: 0 });

const new_entry = (id: string, text: string, files: string[] = []): Entry => ({ id, texts: [text], durable: 0, files });

export const run_chaos = async (seed: number, steps: number): Promise<void> => {
  const random: Random = seeded(seed);
  const log: string[] = [];
  const chats = new Map<string, Expected>();
  const removals = new Map<string, number>();
  let running = 0;
  let era = 0;
  let strays = 0;
  let counter = 0;
  const fault_share = random.pick([0, 0.02, 0.1]);

  const note = (line: string) => log.push(`${log.length} ${line}`);
  const fresh = (kind: string) => `${kind}${(counter += 1)}`;
  const live = () => [...chats.values()].filter((chat) => !chat.gone);

  const boot = async () => {
    const booting = Promise.all([
      init_chats({
        dirs: chat_dirs_in(root),
        legacy_root: path.join(root, "no-legacy"),
        events: {
          changed: () => {},
          removed: (id) => {
            removals.set(id, (removals.get(id) ?? 0) + 1);
            const chat = chats.get(id);
            if (chat) chat.gone = true;
          },
          appended: () => {},
          truncated: () => {},
          questions: () => {},
        },
      }),
    ]);
    let done = false;
    void booting.finally(() => (done = true)).catch(() => undefined);
    while (!done) await run_one_job();
    await booting;
  };

  const start = (name: string, work: () => Promise<void>, on_error: () => void = () => undefined) => {
    note(name);
    running += 1;
    const born = era;
    void work()
      .catch((error: unknown) => {
        if (born === era) {
          note(`${name} failed: ${error instanceof Error ? error.message.slice(-120) : String(error)}`);
          on_error();
        }
      })
      .finally(() => (running -= 1));
    return () => born === era;
  };

  const expected = (id: string, messages: Entry[], title: string, summary = ""): Expected => ({
    id, messages, pending: null, titles: [title], durable_title: 0, summary, pending_summary: null, busy: false, streaming: false, deleting: false, gone: false, searchable: true,
  });

  const create = () => {
    const current = start("create", async () => {
      strays += 1;
      const meta = await create_chat("");
      if (current()) {
        strays -= 1;
        chats.set(meta.id, expected(meta.id, [], ""));
      }
    });
  };

  const upload = async (): Promise<Attachment[]> => (random.chance(0.3) ? [await save_attachment({ name: "note.txt", mime: "text/plain", bytes: Buffer.from("data") })] : []);

  const turn = (chat: Expected, edit: boolean) => {
    const at = edit ? random.pick(chat.messages.flatMap((entry, index) => (entry.id.startsWith("u") ? [index] : []))) : chat.messages.length;
    const kept = chat.messages.slice(0, at);
    const target = chat.messages[at]?.id ?? "";
    chat.busy = true;
    const release = () => {
      chat.busy = false;
      chat.pending = null;
    };
    const user_id = fresh("u");
    const answer_id = fresh("a");
    const current = start(`${edit ? `edit ${target}` : "send"} in ${chat.id.slice(0, 4)} as ${user_id}`, async () => {
      const attachments = await upload();
      if (!current()) return;
      const user = user_message(user_id, `ask ${user_id} end`, attachments);
      const answer = assistant_message(answer_id, "", "streaming");
      const next = [...kept, new_entry(user.id, user.text, attachments.map((file) => file.id)), new_entry(answer.id, "")];
      chat.pending = next;
      await (edit ? replace_tail(chat.id, target, user, answer, choice) : append_turn_pair(chat.id, user, answer));
      if (!current()) return;
      release();
      chat.messages = next;
      if (chat.summary && !next.some((entry) => chat.summary.endsWith(` ${entry.id}`))) chat.summary = "";
      chat.streaming = true;
      set_streaming(chat.id, true);
    }, release);
  };

  const stream = (chat: Expected, end: boolean) => {
    const entry = chat.messages.at(-1);
    assert.ok(entry);
    entry.texts.push(`${last_text(entry)}${fresh("t")} `);
    note(`${end ? "finish" : "stream"} ${entry.id}`);
    update_message(chat.id, entry.id, () => assistant_message(entry.id, last_text(entry), end ? "done" : "streaming"));
    if (!end) return;
    chat.streaming = false;
    set_streaming(chat.id, false);
    const saved = chat.messages.map((message) => [message, message.texts.length - 1] as const);
    const current = start(`flush ${chat.id.slice(0, 4)}`, async () => {
      await flush_chat(chat.id);
      if (current()) saved.forEach(([message, version]) => (message.durable = Math.max(message.durable, version)));
    });
  };

  const summarize = (chat: Expected) => {
    const entry = chat.messages.at(-1);
    assert.ok(entry);
    const text = `${fresh("s")} ${entry.id}`;
    chat.busy = true;
    chat.pending_summary = text;
    const release = () => {
      chat.busy = false;
      chat.pending_summary = null;
    };
    const current = start(`compact ${chat.id.slice(0, 4)}`, async () => {
      await set_summary(chat.id, { text, through_message_id: entry.id });
      if (current()) {
        release();
        chat.summary = text;
      }
    }, release);
  };

  const rename = (chat: Expected) => {
    const title = fresh("title");
    chat.titles.push(title);
    const version = chat.titles.length - 1;
    const current = start(`rename ${chat.id.slice(0, 4)}`, async () => {
      await update_meta(chat.id, { title });
      if (current()) chat.durable_title = Math.max(chat.durable_title, version);
    });
  };

  const fork = (chat: Expected) => {
    const at = random.below(chat.messages.length);
    const messages = chat.messages.slice(0, at + 1).map(copy_entry);
    const { summary } = chat;
    chat.busy = true;
    const current = start(`fork ${chat.id.slice(0, 4)}`, async () => {
      strays += 1;
      const meta = await fork_chat(chat.id, chat.messages[at]!.id);
      if (!current()) return;
      strays -= 1;
      chat.busy = false;
      chats.set(meta.id, expected(meta.id, messages, meta.title, messages.some((entry) => summary.endsWith(` ${entry.id}`)) ? summary : ""));
    }, () => (chat.busy = false));
  };

  const remove = (chat: Expected) => {
    chat.deleting = true;
    const current = start(`delete ${chat.id.slice(0, 4)}`, async () => {
      await delete_chat(chat.id);
      if (current()) chat.deleting = false;
      if (current()) assert.ok(chat.gone, `chat ${chat.id} was reported deleted without its removed event`);
    }, () => (chat.deleting = false));
  };

  const act = () => {
    const open = live().filter((chat) => !chat.deleting);
    if (!open.length || (chats.size < 20 && random.chance(0.12))) return create();
    const chat = random.pick(open);
    const roll = random.below(100);
    if (chat.streaming && roll < 60) return stream(chat, roll < 20);
    if (roll < 10) return rename(chat);
    if (roll < 15) return remove(chat);
    if (roll < 22) return void start(`open ${chat.id.slice(0, 4)}`, async () => void (await get_chat(chat.id)));
    if (chat.busy) return;
    if (roll < 28 && chat.streaming) return summarize(chat);
    if (chat.streaming) return;
    if (!chat.messages.length || roll < 65) return turn(chat, false);
    if (roll < 75) return turn(chat, true);
    if (roll < 85) return fork(chat);
    return summarize(chat);
  };

  const matches = (messages: Message[], entries: Entry[], exact: boolean) =>
    messages.length === entries.length &&
    entries.every((entry, index) => {
      const version = entry.texts.lastIndexOf(text_of(messages[index]!));
      return messages[index]!.id === entry.id && version >= (exact ? entry.texts.length - 1 : entry.durable);
    });

  const read = async (id: string): Promise<Chat | null> => {
    const loaded = get_chat(id);
    await drain_disk(() => running > 0);
    return loaded;
  };

  const shown = (chat: Chat) => JSON.stringify({ title: chat.title, summary: chat.summary?.text, messages: chat.messages.map((message) => [message.id, message.role === "assistant" ? message.status : "", text_of(message)]) });

  const check = async (exact: boolean) => {
    const listed = list_chats().map((meta) => meta.id);
    for (const chat of chats.values()) {
      assert.ok((removals.get(chat.id) ?? 0) <= 1, `chat ${chat.id} was removed ${removals.get(chat.id)} times`);
      if (chat.gone) {
        assert.ok(!listed.includes(chat.id), `deleted chat ${chat.id} is back in the list`);
        continue;
      }
      assert.ok(listed.includes(chat.id), `chat ${chat.id} is missing from the list`);
      const actual = await read(chat.id);
      assert.ok(actual, `chat ${chat.id} cannot be read`);
      const state = `chat ${chat.id}: expected ${JSON.stringify(chat)}, got ${shown(actual)}`;
      const as_pending = !exact && chat.pending !== null && matches(actual.messages, chat.pending, false);
      assert.ok(as_pending || matches(actual.messages, chat.messages, exact), `messages differ in ${state}`);
      const entries = as_pending ? chat.pending! : chat.messages;
      const title = chat.titles.lastIndexOf(actual.title);
      assert.ok(title >= (exact ? chat.titles.length - 1 : chat.durable_title), `title went back in ${state}`);
      const note_text = actual.summary?.text ?? "";
      const kept = entries.some((entry) => chat.summary.endsWith(` ${entry.id}`)) ? chat.summary : "";
      assert.ok(note_text === kept || (!exact && note_text === chat.pending_summary), `summary differs in ${state}`);
      assert.equal(actual.message_count, actual.messages.length, `message count is wrong in ${state}`);
      assert.ok(chat.streaming && exact ? true : actual.messages.every((message) => message.role === "user" || message.status !== "streaming"), `a turn still runs after a restart in ${state}`);
      for (const file of attachment_ids(actual.messages)) {
        assert.ok(has_file(path.join(media_dirs_in(root).attachments, file)), `attachment ${file} is gone, but ${state} uses it`);
      }
      const asked = entries.findLast((entry) => entry.id.startsWith("u"));
      if (exact && chat.searchable && asked) {
        const hits = search_chats(last_text(asked));
        await drain_disk(() => running > 0);
        assert.ok((await hits).some((hit) => hit.chat_id === chat.id), `search does not find the last message of ${state}`);
      }
      if (exact) continue;
      Object.assign(chat, { messages: entries, summary: note_text, titles: [actual.title], durable_title: 0, pending: null, pending_summary: null, busy: false, streaming: false, deleting: false });
      entries.forEach((entry, index) => Object.assign(entry, { texts: [text_of(actual.messages[index]!)], durable: 0 }));
    }
    const unknown = listed.filter((id) => !chats.has(id));
    assert.ok(unknown.length <= strays, `${unknown.length} chats nobody created: ${unknown.join(", ")}`);
    const counted = new Map<string, number>();
    for (const id of listed) {
      for (const file of attachment_ids((await read(id))?.messages ?? [])) counted.set(file, (counted.get(file) ?? 0) + 1);
    }
    assert.deepEqual([...refs].sort(), [...counted].sort(), "attachment counts differ from the chats");
  };

  const settle = async () => {
    set_faults(0);
    await drain_disk(() => running > 0);
    await check(true);
  };

  const restart = async (kill: boolean) => {
    note(kill ? "killed" : "quit");
    set_faults(0);
    if (!kill) {
      flush_all_sync();
      flush_pending_sync();
      for (const chat of chats.values()) {
        chat.messages.forEach((entry) => (entry.durable = entry.texts.length - 1));
        chat.durable_title = chat.titles.length - 1;
      }
    }
    const saved = copy_files();
    era += 1;
    for (const chat of [...chats.values()]) {
      if (kill) chat.searchable = false;
      if (chat.deleting && !chat.gone) {
        chats.delete(chat.id);
        strays += 1;
      }
    }
    use_files(new Map(saved));
    await drain_disk(() => running > 0);
    use_files(saved);
    await boot();
    const swept = random.chance(0.5) ? sweep_attachments() : null;
    await drain_disk(() => running > 0);
    await swept;
    await check(false);
  };

  start_disk(random);
  const { error, warn, info } = console;
  Object.assign(console, { error: () => {}, warn: () => {}, info: () => {} });
  try {
    init_media(media_dirs_in(root));
    await boot();
    const allow_kill = random.chance(0.5);
    for (let step = 0; step < steps; step += 1) {
      set_faults(fault_share);
      act();
      await settle_microtasks();
      for (let left = random.below(9); left > 0; left -= 1) await run_one_job();
      if (random.chance(0.2)) await pass_time(random.below(2500));
      const roll = random.below(100);
      if (roll < 4) await settle();
      else if (roll < 7) await restart(allow_kill && random.chance(0.5));
    }
    await settle();
    await restart(false);
  } catch (failure) {
    throw new Error(`chaos seed ${seed}: ${failure instanceof Error ? (failure.stack ?? failure.message) : String(failure)}\n\nlast steps:\n${log.slice(-40).join("\n")}`, { cause: failure });
  } finally {
    Object.assign(console, { error, warn, info });
    stop_disk();
  }
};
