import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat } from "../shared/chat.ts";
import type { OpenQuestion, QuestionStates } from "../shared/questions.ts";
import { begin_load, empty_chat_view, finish_load, set_questions } from "../src/state/chat-view-reduce.ts";
import { after_send, current_index, empty_draft, shown_answer, submission, with_answer, with_text, type QuestionDraft } from "../src/state/question-drafts.ts";
import { bundle, install_dom, quiet_vx } from "./dom-kit.ts";

const open_question = (index: number, options: string[] = ["yes", "no"]): OpenQuestion => ({
  id: `a1:c0_0:${index}`,
  message_id: "a1",
  call_id: "c0_0",
  index,
  title: `Question ${index}?`,
  options,
});

const group = [open_question(0), open_question(1, []), open_question(2)];

const chat = (id: string): Chat => ({
  id,
  title: "t",
  project_path: "D:\\p",
  workspace: "",
  pinned: false,
  created_at: "2026-10-10T10:00:00.000Z",
  updated_at: "2026-10-10T10:00:00.000Z",
  message_count: 0,
  streaming: false,
  summary: null,
  messages: [],
  questions: {},
});

test("the current question follows the draft id and falls back to the first open question", () => {
  assert.equal(current_index(group, empty_draft), 0);
  assert.equal(current_index(group, { ...empty_draft, current: "a1:c0_0:2" }), 2);
  assert.equal(current_index(group, { ...empty_draft, current: "gone:c0_0:0" }), 0);
  assert.equal(current_index(group.slice(0, 1), { ...empty_draft, current: "a1:c0_0:2" }), 0);
});

test("an answer is stored under its id and moves on to the next question, the last one stays current", () => {
  const first = with_answer(group, empty_draft, "a1:c0_0:0", "yes");
  assert.deepEqual(first, { current: "a1:c0_0:1", answers: { "a1:c0_0:0": "yes" }, texts: {} });
  const skipped = with_answer(group, first, "a1:c0_0:1", "");
  assert.deepEqual(skipped, { current: "a1:c0_0:2", answers: { "a1:c0_0:0": "yes", "a1:c0_0:1": "" }, texts: {} });
  const last = with_answer(group, skipped, "a1:c0_0:2", "no");
  assert.equal(last.current, "a1:c0_0:2");
  const changed = with_answer(group, last, "a1:c0_0:0", "no");
  assert.equal(changed.answers["a1:c0_0:0"], "no");
  assert.equal(changed.current, "a1:c0_0:1");
  assert.deepEqual(first.answers, { "a1:c0_0:0": "yes" });
});

test("typed but unconfirmed text survives moving between questions and gives way to a confirmed answer", () => {
  const typed = with_text(empty_draft, "a1:c0_0:1", "port 8080");
  assert.deepEqual(typed, { current: null, answers: {}, texts: { "a1:c0_0:1": "port 8080" } });
  const moved = { ...typed, current: "a1:c0_0:2" };
  assert.equal(shown_answer(moved, "a1:c0_0:1"), "port 8080");
  assert.deepEqual(submission(group, moved), [
    { id: "a1:c0_0:0", answer: "" },
    { id: "a1:c0_0:1", answer: "" },
    { id: "a1:c0_0:2", answer: "" },
  ]);
  const confirmed = with_answer(group, moved, "a1:c0_0:1", "port 9090");
  assert.deepEqual(confirmed.texts, {});
  assert.equal(shown_answer(confirmed, "a1:c0_0:1"), "port 9090");
  const edited = with_text(confirmed, "a1:c0_0:1", "port 7070");
  assert.equal(shown_answer(edited, "a1:c0_0:1"), "port 7070");
  assert.equal(shown_answer(with_text(edited, "a1:c0_0:1", ""), "a1:c0_0:1"), "port 9090");
  assert.equal(shown_answer(empty_draft, "a1:c0_0:1"), undefined);
});

test("a submission covers every open question in order and sends skipped and unvisited ones empty", () => {
  const draft: QuestionDraft = { current: "a1:c0_0:2", answers: { "a1:c0_0:2": "no", "old:c0_0:0": "stale" }, texts: { "a1:c0_0:0": "draft" } };
  assert.deepEqual(submission(group, draft), [
    { id: "a1:c0_0:0", answer: "" },
    { id: "a1:c0_0:1", answer: "" },
    { id: "a1:c0_0:2", answer: "no" },
  ]);
  assert.deepEqual(submission([], draft), []);
});

test("an answered question that was edited again is sent with the text its form shows, cleared text falls back to the answer", async (t) => {
  const sent: unknown[] = [];
  const dom = install_dom({ ...quiet_vx, invoke: async (_name, _chat_id, answers) => void sent.push(answers) });
  t.after(dom.restore);
  const client = await bundle(['export * from "./src/state/questions.ts";'], []);
  const pair = [open_question(0), open_question(1, [])];
  const [first, second] = pair.map((question) => question.id);
  client.record_answer("c1", pair, first, "yes");
  client.show_question("c1", first);
  client.record_text("c1", first, " port 7070 ");
  client.show_question("c1", second);
  assert.equal(shown_answer(client.question_drafts_store.get().c1, first), " port 7070 ");
  assert.deepEqual(await client.submit_answers("c1", pair, second, "done"), { ok: true });
  assert.deepEqual(sent, [[{ id: first, answer: "port 7070" }, { id: second, answer: "done" }]]);
  assert.deepEqual(client.question_drafts_store.get().c1, { current: null, answers: { [first]: "port 7070", [second]: "done" }, texts: {} });

  const answered = with_answer(pair, empty_draft, first, "yes");
  assert.equal(submission(pair, with_text(answered, first, "   "))[0].answer, "yes");
  assert.equal(submission(pair, with_text(answered, first, ""))[0].answer, "yes");
  assert.equal(submission(pair, with_text(with_answer(pair, empty_draft, first, ""), first, "never confirmed"))[0].answer, "");
});

test("after a send only the given answers stay, so a reopened question shows them again from the first one", () => {
  const sent = [
    { id: "a1:c0_0:0", answer: "yes" },
    { id: "a1:c0_0:1", answer: "  " },
    { id: "a1:c0_0:2", answer: "" },
  ];
  assert.deepEqual(after_send(sent), { current: null, answers: { "a1:c0_0:0": "yes" }, texts: {} });
  assert.equal(current_index(group, after_send(sent)), 0);
});

test("question states replace the map of a ready chat and of a loading chat that already has one", () => {
  const ready = finish_load(begin_load(empty_chat_view, "c1"), "c1", chat("c1"));
  const updated = set_questions(ready, "c1", { "a1:c0_0:0": "sending" });
  assert.deepEqual(updated.entries.c1?.chat?.questions, { "a1:c0_0:0": "sending" });
  assert.equal(updated.entries.c1?.status, "ready");
  assert.equal(updated.entries.c1?.chat?.messages, ready.entries.c1?.chat?.messages);
  const reloading = begin_load(updated, "c1");
  const changed = set_questions(reloading, "c1", { "a1:c0_0:0": "answered" });
  assert.equal(changed.entries.c1?.status, "loading");
  assert.deepEqual(changed.entries.c1?.chat?.questions, { "a1:c0_0:0": "answered" });
});

test("question states for an unknown chat or a first load without a chat change nothing", () => {
  const loading = begin_load(empty_chat_view, "c1");
  assert.equal(set_questions(loading, "c1", { "a1:c0_0:0": "dismissed" }), loading);
  assert.equal(set_questions(loading, "c2", { "a1:c0_0:0": "dismissed" }), loading);
  const failed = finish_load(loading, "c1", null);
  assert.equal(set_questions(failed, "c1", { "a1:c0_0:0": "dismissed" }), failed);
});

test("the newest complete question map survives a delayed first chat snapshot, reload or answer release", async (t) => {
  const listeners = new Map<string, (payload: unknown) => void>();
  const replies: { resolve: (value: Chat) => void; reject: (error: Error) => void }[] = [];
  const dom = install_dom({
    ...quiet_vx,
    invoke: () => new Promise<Chat>((resolve, reject) => replies.push({ resolve, reject })),
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
  });
  const client = await bundle(['export * from "./src/state/chat-view.ts";'], []);
  t.after(client.init_chat_view());
  t.after(dom.restore);
  const updated = (chat_id: string, questions: QuestionStates) => listeners.get("questions:changed")?.({ chat_id, questions });
  const questions_of = (id: string) => client.chat_view_store.get().entries[id]?.chat?.questions;
  const closed: QuestionStates = { "a1:c0_0:0": "dismissed" };
  const sending: QuestionStates = { "a1:c0_0:0": "sending" };
  const read = (id: string) => {
    const done = client.load_chat(id);
    const reply = replies.shift();
    assert.ok(reply);
    return { done, ...reply };
  };
  const first = read("first");
  const other = read("other");
  updated("first", closed);
  first.resolve(chat("first"));
  other.resolve({ ...chat("other"), questions: sending });
  await Promise.all([first.done, other.done]);
  assert.deepEqual(questions_of("first"), closed);
  assert.deepEqual(questions_of("other"), sending);

  const reload = read("other");
  updated("other", {});
  assert.deepEqual(questions_of("other"), {});
  reload.resolve({ ...chat("other"), questions: sending });
  await reload.done;
  assert.deepEqual(questions_of("other"), {});

  const released = read("released");
  updated("released", sending);
  updated("released", {});
  released.resolve({ ...chat("released"), questions: sending });
  await released.done;
  assert.deepEqual(questions_of("released"), {});

  const failed = read("released");
  updated("released", closed);
  const logs = t.mock.method(console, "error", () => {});
  failed.reject(new Error("offline"));
  await failed.done;
  assert.equal(logs.mock.callCount(), 1);
  assert.deepEqual(questions_of("released"), closed);
  const retry = read("released");
  retry.resolve(chat("released"));
  await retry.done;
  assert.deepEqual(questions_of("released"), {});
});
