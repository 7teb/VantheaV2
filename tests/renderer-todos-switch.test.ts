import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AssistantMessage, Chat, Todo, ToolStep } from "../shared/chat.ts";
import { bundle, install_dom, quiet_vx, stub_components, type FakeElement } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

const todo = (id: string, status: Todo["status"]): Todo => ({ id, text: `task ${id}`, status });

const todo_step = (todos: Todo[]): ToolStep => ({
  id: "t1",
  round: 0,
  kind: "tool",
  index: 0,
  call_id: "t1",
  name: "update_todos",
  args: {},
  status: "done",
  progress: null,
  approval: null,
  view: { kind: "todos", todos },
  error: null,
  result_text: "",
  started_at: 1,
  ended_at: 2,
});

const chat_with = (id: string, todos: Todo[]): Chat => {
  const message: AssistantMessage = {
    id: `${id}-m1`,
    role: "assistant",
    model: "m",
    effort: "",
    mode: "auto",
    plan: false,
    created_at: "2026-10-15T10:00:00.000Z",
    ended_at: "2026-10-15T10:00:05.000Z",
    status: "done",
    steps: [todo_step(todos)],
    reasoning_details: [],
    retry: null,
    error: null,
    context: null,
    last_seq: 0,
  };
  return {
    id,
    title: id,
    project_path: "",
    workspace: "",
    pinned: false,
    created_at: "2026-10-15T10:00:00.000Z",
    updated_at: "2026-10-15T10:00:00.000Z",
    message_count: 1,
    streaming: false,
    summary: null,
    messages: [message],
    questions: {},
  };
};

const todo_cards = () => container.matching((element) => element.className.split(" ").includes("task-card"));

const show = (chat_id: string) => client.flushSync(() => root.render(client.createElement(client.TaskCard, { key: chat_id, chat_id })));

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { TaskCard } from "./src/features/chat/TaskCard.tsx";',
      'export { agents_store } from "./src/state/agents.ts";',
      'export { workflows_store } from "./src/state/workflows.ts";',
      'export { chat_view_store } from "./src/state/chat-view.ts";',
      'export { empty_chat_view, begin_load, finish_load } from "./src/state/chat-view-reduce.ts";',
    ],
    [stub_components("TaskCard.tsx", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

const rows = () => container.matching((element) => element.tagName === "LI").map((row) => [row.textContent, row.getAttribute("data-status")]);

test("the chat shows one task card with the open list of its own chat, also after switching back and forth", () => {
  let state = client.empty_chat_view;
  for (const [id, todos] of [
    ["a", [todo("1", "done"), todo("2", "in_progress"), todo("3", "pending")]],
    ["b", [todo("4", "pending")]],
    ["finished", [todo("5", "done")]],
  ] as const) {
    state = client.finish_load(client.begin_load(state, id), id, chat_with(id, [...todos]));
  }
  client.chat_view_store.set(state);
  for (const chat_id of ["a", "b", "a", "finished", "b", "c", "a"]) {
    show(chat_id);
    assert.equal(todo_cards().length, chat_id === "a" || chat_id === "b" ? 1 : 0, chat_id);
  }
  assert.deepEqual(rows(), [["task 1", "done"], ["task 2", "in_progress"], ["task 3", "pending"]]);
});

const spinning = () => container.matching((element) => element.getAttribute("data-turning") === "true").length;

test("the running mark turns while the turn runs", () => {
  show("a");
  assert.equal(spinning(), 0);
  const chat = chat_with("a", [todo("2", "in_progress")]);
  client.flushSync(() => client.chat_view_store.set(client.finish_load(client.begin_load(client.empty_chat_view, "a"), "a", { ...chat, messages: [{ ...chat.messages[0], status: "streaming" }] })));
  assert.equal(spinning(), 1);
});

test("after the turn the running mark keeps turning while a sub-agent or workflow of this chat works", () => {
  const set = (store: any, chat_id: string, extra: object) => client.flushSync(() => store.set({ ...store.get(), chat_id, ...extra }));
  const agents = (status: string) => ({ agents: [{ agent_id: "x", runs: [{ run_id: "r", status }] }] });
  const workflows = (status: string) => ({ runs: { w: { run_id: "w", status } } });
  client.flushSync(() => client.chat_view_store.set(client.finish_load(client.begin_load(client.empty_chat_view, "a"), "a", chat_with("a", [todo("1", "in_progress"), todo("2", "pending")]))));
  show("a");
  assert.equal(spinning(), 0);
  set(client.agents_store, "a", agents("running"));
  assert.equal(spinning(), 1);
  set(client.agents_store, "a", agents("failed"));
  assert.equal(spinning(), 0);
  set(client.agents_store, "b", agents("running"));
  assert.equal(spinning(), 0);
  set(client.workflows_store, "a", workflows("running"));
  assert.equal(spinning(), 1);
  set(client.workflows_store, "a", workflows("completed"));
  assert.equal(spinning(), 0);
});
