import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AssistantMessage, Message, UserMessage } from "../shared/chat.ts";
import type { ModelCatalog } from "../shared/models.ts";
import { model_changes, model_name } from "../src/features/chat/model-change.ts";
import { turn_segments } from "../src/state/turn-groups.ts";
import { bundle, install_dom, quiet_vx, stub_components, type FakeElement } from "./dom-kit.ts";

const asked = (id: string, origin: UserMessage["origin"] = "user"): UserMessage => ({
  id,
  role: "user",
  text: "Check the parser.",
  attachments: [],
  origin,
  created_at: "2026-12-25T08:00:00.000Z",
});

const answer = (id: string, model: string, quiet = false): AssistantMessage => ({
  id,
  role: "assistant",
  model,
  effort: "high",
  mode: "auto",
  plan: false,
  created_at: "2026-12-25T08:00:01.000Z",
  ended_at: "2026-12-25T08:00:30.000Z",
  status: "done",
  steps: [{ id: `${id}_t`, round: 1, kind: "text", text: "Done." }],
  reasoning_details: [],
  retry: null,
  error: null,
  context: null,
  last_seq: 1,
  ...(quiet ? { quiet: true as const } : {}),
});

const changes_of = (messages: Message[]) => Object.fromEntries(model_changes(turn_segments(messages)));

test("the first message on another model gets the change, in both directions", () => {
  const messages = [asked("u1"), answer("a1", "v/small"), asked("u2"), answer("a2", "v/big"), asked("u3"), answer("a3", "v/big"), asked("u4"), answer("a4", "v/small")];
  assert.deepEqual(changes_of(messages), { u2: { from: "v/small", to: "v/big" }, u4: { from: "v/big", to: "v/small" } });
});

test("one model, the Flex route of the same model and a message without an answer bring no change", () => {
  assert.deepEqual(changes_of([asked("u1"), answer("a1", "v/big"), asked("u2"), answer("a2", "v/big:floor"), asked("u3")]), {});
});

test("a quiet scheduled run on another model does not count, a visible one does", () => {
  const run = (quiet: boolean) => [asked("u1"), answer("a1", "v/big"), asked("p1", "scheduled"), answer("r1", "v/small", quiet), asked("u2"), answer("a2", "v/big")];
  assert.deepEqual(changes_of(run(true)), {});
  assert.deepEqual(changes_of(run(false)), { p1: { from: "v/big", to: "v/small" }, u2: { from: "v/small", to: "v/big" } });
});

test("a turn that an agent report continues on the new model still leaves the change to the next message", () => {
  const messages = [asked("u1"), answer("a1", "v/big"), asked("n1", "agent_report"), answer("a2", "v/small"), asked("u2"), answer("a3", "v/small")];
  assert.equal(turn_segments(messages).length, 4);
  assert.deepEqual(changes_of(messages), { u2: { from: "v/big", to: "v/small" } });
});

test("a model that left the catalog is named by its id", () => {
  assert.equal(model_name({ models: [] } as unknown as ModelCatalog, "v/gone"), "v/gone");
});

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'import { translate } from "./src/i18n/translate.ts";',
      'export const model_changed = (from, to) => translate("en", "chat.model_changed", { from, to });',
      'export { MessageList } from "./src/features/chat/MessageList.tsx";',
    ],
    [
      stub_components("MessageList.tsx", {
        UserMessage: 'import { createElement } from "react"; export const UserMessage = ({ message }) => createElement("p", null, message.id);',
        AssistantMessage: 'import { createElement } from "react"; export const AssistantMessage = ({ messages }) => createElement("p", null, messages[0].id);',
      }),
    ],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

test("the chat draws the line with both models directly above the message that starts on the new one", () => {
  const messages = [asked("u1"), answer("a1", "v/small"), asked("u2"), answer("a2", "v/big")];
  client.flushSync(() => root.render(client.createElement(client.MessageList, { chat_id: "c1", chat: { messages, summary: null } })));
  const column = container.matching((element) => element.className === "chat-column")[0];
  assert.deepEqual(
    column?.childNodes.map((node) => node.textContent),
    ["u1", "a1", client.model_changed("v/small", "v/big"), "u2", "a2"],
  );
});
