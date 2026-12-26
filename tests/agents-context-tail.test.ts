import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, mock, test } from "node:test";
import { stored_agent_context } from "../electron/agents/live.ts";
import { read_journal_tail } from "../electron/agents/journal.ts";
import { begin_run, create_agent, end_run, init_agent_store, run_file } from "../electron/agents/store.ts";
import { fork_of } from "../electron/agents/fork.ts";
import type { SentRequest } from "../electron/tools/types.ts";

let root = "";

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-agent-tail-"));
  await init_agent_store(root);
});

after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const lines = (rows: unknown[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

const usage = { used: 4000, limit: 5000, floor: 100, calibration: { prompt_tokens: 90, estimate: 80 } };

test("the end of a long run file is read without the lines before it, a half written last line falls back", async () => {
  const file = path.join(root, "run.jsonl");
  assert.deepEqual(await read_journal_tail(file), []);
  await fs.writeFile(file, lines(["\u{1f30a}".repeat(9000), { seq: 2 }, { seq: 3 }]));
  assert.deepEqual(await read_journal_tail(file), [{ seq: 2 }, { seq: 3 }]);
  await fs.appendFile(file, '{"seq":4');
  assert.deepEqual(await read_journal_tail(file), []);
});

test("continuing an agent takes its context from the end of the run, or from the whole run when it ended differently", async () => {
  const agent = create_agent({ chat_id: "c", name: "Scout", description: "", topic: "", scope: [], model: "test", effort: "", profile: "explore", without_tools: [], project_root: root });
  const run = begin_run(agent, "go", "parent");
  end_run(agent.agent_id, run.run_id, "completed", "done");
  const file = run_file(agent.agent_id, run.run_id);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const text = { type: "text", round: 0, delta: "a", seq: 1, at: 1 };
  const context = { type: "context", usage, seq: 2, at: 2 };
  const expected = { calibration: usage.calibration, floor: usage.floor };
  await fs.writeFile(file, lines([text, context, { type: "end", status: "done", error: null, seq: 3, at: 3 }]));
  const whole = mock.method(fs, "readFile");
  assert.deepEqual(await stored_agent_context(agent), expected);
  assert.equal(whole.mock.callCount(), 0);
  await fs.writeFile(file, lines([text, context, { ...text, seq: 3 }, { type: "end", status: "done", error: null, seq: 4, at: 4 }]));
  assert.deepEqual(await stored_agent_context(agent), expected);
  assert.equal(whole.mock.callCount(), 1);
  whole.mock.restore();
});

test("agents that start on a copy of the chat share its screenshots but change nothing in it", () => {
  const url = `data:image/png;base64,${"A".repeat(4 * 1024 * 1024)}`;
  const request: SentRequest = {
    messages: [
      { role: "system", content: "system" },
      { role: "user", content: [{ type: "text", text: "look" }, { type: "image_url", image_url: { url } }, { type: "input_audio", input_audio: { data: "AAA=", format: "wav" }, tokens: 1, seconds: 1 }] },
      { role: "assistant", content: null, tool_calls: [{ type: "function", id: "c", function: { name: "read_file", arguments: "{}" } }], reasoning_details: [{ items: [{ text: "x" }] }] },
      { role: "tool", tool_call_id: "c", content: "result" },
    ],
    tools: [],
  };
  const before_change = structuredClone(request);
  const started = process.memoryUsage().heapUsed;
  const copies = Array.from({ length: 20 }, () => fork_of(request));
  assert.ok(process.memoryUsage().heapUsed - started < 20 * 1024 * 1024);
  const [user, answer, result] = copies[0]?.messages ?? [];
  assert.ok(user?.role === "user" && Array.isArray(user.content) && answer?.role === "assistant" && answer.tool_calls && result);
  const [text, image, audio] = user.content;
  assert.ok(text?.type === "text" && image?.type === "image_url" && audio?.type === "input_audio");
  text.text = "changed";
  image.image_url.url = "changed";
  audio.input_audio.data = "changed";
  user.content.length = 1;
  answer.tool_calls[0].function.arguments = "changed";
  (answer.reasoning_details?.[0] as { items: unknown[] }).items.length = 0;
  result.content = "changed";
  assert.deepEqual(request, before_change);
  assert.deepEqual(copies[1]?.messages, before_change.messages.slice(1));
});
