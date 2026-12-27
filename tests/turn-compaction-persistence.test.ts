import assert from "node:assert/strict";
import native_fs from "node:fs";
import fs from "node:fs/promises";
import { mock, test } from "node:test";
import { chat_file } from "../electron/chats/files.ts";
import { append_message, create_chat, flush_all_sync, flush_chat, get_chat, set_summary, update_message } from "../electron/chats/store.ts";
import { create_emitter } from "../electron/turn/emit.ts";
import { build_api_messages, uncompacted_work } from "../electron/turn/history.ts";
import { run_compaction_turn } from "../electron/turn/loop.ts";
import { assistant_message, boot_chats, make_root, user_message } from "./fixtures/legacy/harness.ts";
import { completed, ends, harness } from "./turn-loop-harness.ts";

test("a failed compaction save retains the previous note, replay and retry after the terminal flush", async () => {
  const root = await make_root("vx-compact-save-");
  try {
    await boot_chats(root);
    const { id } = await create_chat("");
    const previous = { text: "prior note", through_message_id: "old" };
    await append_message(id, assistant_message("old", "earlier answer"));
    await set_summary(id, previous);
    await append_message(id, user_message("request", "go"));
    const answer = assistant_message("answer", "");
    for (let round = 0; round < 16; round += 1) {
      answer.steps.push({ kind: "text", id: `step-${round}`, round, text: `fact ${round}` });
    }
    answer.last_seq = answer.steps.length;
    await append_message(id, answer);
    await append_message(id, assistant_message("compact", "", "streaming"));
    const { session, events } = harness(async () => completed({ content: "uncommitted note" }), []);
    session.chat_id = id;
    session.message_id = "compact";
    session.compaction.save = ({ note, facts, through_round }) => set_summary(id, { text: note, facts, through_round, through_message_id: session.message_id });
    let terminal = Promise.resolve();
    session.emit = create_emitter(id, session.message_id, {
      update_message,
      forward: (event) => events.push(event),
      flush: (chat_id) => { terminal = flush_chat(chat_id); },
    });
    const replay = async () => {
      const chat = await get_chat(id);
      assert.ok(chat);
      return build_api_messages({ ...chat, model: session.model, system: "system", agent_tools: false });
    };
    const before = await replay();
    const rename = native_fs.renameSync;
    const failure = mock.method(native_fs, "renameSync", (from: native_fs.PathLike, to: native_fs.PathLike) => {
      if (to === chat_file(id)) {
        failure.mock.restore();
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      }
      rename(from, to);
    });
    await run_compaction_turn(session, [...before]);
    await terminal;
    assert.deepEqual(ends(events).map((end) => end.status), ["failed"]);
    assert.match(ends(events)[0].error?.message ?? "", /disk full/);
    await boot_chats(root);
    const restored = await get_chat(id);
    assert.ok(restored);
    assert.deepEqual(restored.summary, previous);
    assert.equal(uncompacted_work(restored.messages, restored.summary), true);
    assert.deepEqual(await replay(), before);
  } finally {
    mock.restoreAll();
    flush_all_sync();
    await fs.rm(root, { force: true, recursive: true });
  }
});
