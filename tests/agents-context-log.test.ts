import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { create_context_log, read_context_log } from "../electron/agents/context-log.ts";
import type { ApiMessage } from "../electron/model/types.ts";

let root = "";

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "vx-context-log-"));
});

after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const user = (content: string): ApiMessage => ({ role: "user", content });

const stored_form = (messages: ApiMessage[]): unknown => JSON.parse(JSON.stringify(messages));

test("every save reads back as the messages of that moment, through added calls, trimmed results, images and compaction", async () => {
  const file = path.join(root, "context.jsonl");
  const log = create_context_log(file);
  const messages: ApiMessage[] = [user("task")];
  const assistant: ApiMessage = { role: "assistant", content: null, reasoning: "thinking" };
  const result: ApiMessage = { role: "tool", tool_call_id: "c1", content: "long result" };
  const picture: ApiMessage = { role: "user", tool_images: true, content: [{ type: "text", text: "shot" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] };
  const changes: (() => void)[] = [
    () => messages.push(assistant),
    () => Object.assign(assistant, { tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{}" } }] }),
    () => messages.push(result, picture),
    () => Object.assign(result, { content: "[trimmed]" }),
    () => {
      if (Array.isArray(picture.content)) picture.content[1] = { type: "text", text: "[left out]" };
    },
    () => delete assistant.reasoning,
    () => messages.splice(0, messages.length, user("task"), user("note after compaction")),
    () => messages.push(user("next")),
  ];
  await log.start(messages);
  assert.deepEqual(await read_context_log(file), stored_form(messages));
  for (const change of changes) {
    change();
    log.save(messages);
    assert.deepEqual(await read_context_log(file), stored_form(messages));
  }
  const size = fs.statSync(file).size;
  log.save(messages);
  assert.equal(fs.statSync(file).size, size);
  await log.drop();
  assert.equal(await read_context_log(file), null);
});

test("saves made while the first write still runs are caught up right after it", async () => {
  const file = path.join(root, "starting.jsonl");
  const log = create_context_log(file);
  const messages = [user("task")];
  const starting = log.start(messages);
  messages.push(user("one"));
  log.save(messages);
  messages.push(user("two"));
  log.save(messages);
  await starting;
  await log.started();
  assert.deepEqual(await read_context_log(file), stored_form(messages));
});

test("a save writes only what is new", async () => {
  const file = path.join(root, "growing.jsonl");
  const log = create_context_log(file);
  const messages = [user("x".repeat(500_000))];
  await log.start(messages);
  const before_round = fs.statSync(file).size;
  messages.push(user("small"));
  log.save(messages);
  assert.ok(fs.statSync(file).size - before_round < 200);
});

test("a line cut off by a crash is ignored, a file with nothing readable counts as absent", async () => {
  const file = path.join(root, "torn.jsonl");
  const log = create_context_log(file);
  const messages = [user("task")];
  await log.start(messages);
  messages.push(user("kept"));
  log.save(messages);
  const kept = stored_form(messages);
  const whole = fs.statSync(file).size;
  messages.push(user("lost with the crash"));
  log.save(messages);
  fs.truncateSync(file, whole + 20);
  assert.deepEqual(await read_context_log(file), kept);
  fs.truncateSync(file, 10);
  assert.equal(await read_context_log(file), null);
});

test("a save that failed is made up for by the next one", async (t) => {
  const file = path.join(root, "full-disk.jsonl");
  const log = create_context_log(file);
  const messages = [user("task")];
  await log.start(messages);
  const broken = t.mock.method(fs, "appendFileSync", () => {
    throw new Error("no space left");
  });
  messages.push(user("one"));
  log.save(messages);
  broken.mock.restore();
  messages.push(user("two"));
  log.save(messages);
  assert.deepEqual(await read_context_log(file), stored_form(messages));
});
