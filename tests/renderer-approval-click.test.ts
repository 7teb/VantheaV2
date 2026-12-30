import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ApprovalDecision, PendingApprovalRequest } from "../shared/approval.ts";
import { hold_decision, resolve_decision, wait_for_decision } from "../electron/permissions/approvals.ts";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

let client: any;
let dom: ReturnType<typeof install_dom>;
let root: any;
const holds: string[] = [];

const props_of = (element: FakeElement): any => (element as any)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];

before(async () => {
  dom = install_dom({
    invoke: async (name, ...args: any[]) => {
      if (name === "turn:hold_approval") return hold_decision(args[0], args[1]);
      if (name === "turn:approve") return resolve_decision(args[0], args[1], args[2]);
      if (name === "agents:hold_approval") {
        holds.push(args[2]);
        return hold_decision(args[1], args[2]);
      }
      if (name === "agents:approve") return resolve_decision(args[1], args[2], args[3]);
      return undefined;
    },
    on: () => () => {},
    send: () => {},
  });
  client = await bundle([
    'export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";',
    'export { ApprovalCard } from "./src/features/tools/ApprovalCard.tsx";',
  ], [stub_components("ApprovalCard.tsx", { ApprovalDetail: "export const ApprovalDetail = () => null; export const ApprovalHead = () => null;", ReviewNote: "export const ReviewLines = () => null;" })]);
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root.unmount();
  dom.restore();
});

test("Yes clicked just before the deadline counts, although the card plays its choice first", async () => {
  for (const run of [undefined, { agent_id: "a1", run_id: "r1" }]) {
    const key = run ? run.run_id : "c1";
    const request: PendingApprovalRequest = {
      kind: "command", command: "npm run build", cwd: ".", background: false, grant_prefix: null, request_id: `request-${key}`, expires_at: Date.now() + 120,
      review: { id: "r", source: "unavailable", reason: "", rule_source: "none", rule: "", failure: "timeout" },
    };
    const decided: Promise<ApprovalDecision> = wait_for_decision({ key, chat_id: "c1", call_id: "c0_0", request, signal: new AbortController().signal });
    client.flushSync(() => root.render(client.createElement(client.ApprovalCard, { key, chat_id: "c1", request, run })));
    const yes = dom.document.body.matching((element) => element.getAttribute("role") === "radio")[0];
    client.flushSync(() => props_of(yes).onClick());
    assert.deepEqual(await decided, { approved: true, grant: "once", feedback: "" });
  }
});

const command_of = (id: string, skip_ms: number): PendingApprovalRequest => ({
  kind: "command", command: "npm run deploy", cwd: ".", background: false, grant_prefix: null, request_id: id, expires_at: Date.now() + skip_ms,
  review: { id: "r", source: "unavailable", reason: "", rule_source: "none", rule: "", failure: "timeout" },
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const queued_agents = (chat_id: string, first_ms: number) => {
  const show = (request: PendingApprovalRequest) =>
    client.flushSync(() => root.render(client.createElement(client.ApprovalCard, { key: request.request_id, chat_id, request, run: { agent_id: "b", run_id: `${chat_id}-b` } })));
  const ask = (name: string, skip_ms: number, on_update?: (request: PendingApprovalRequest) => void): Promise<ApprovalDecision> => {
    const id = `${chat_id}-${name}`;
    return wait_for_decision({ key: id, chat_id, call_id: "c0_0", request: command_of(id, skip_ms), signal: new AbortController().signal, queue: chat_id, on_update });
  };
  return { first: ask("a", first_ms), second: ask("b", 120, show) };
};

const type = (text: string) => {
  const [input] = dom.document.body.matching((element) => element.tagName === "TEXTAREA");
  client.flushSync(() => props_of(input).onChange({ target: { value: text } }));
};

const submit_button = () => dom.document.body.matching((element) => element.className === "question-button")[0];

test("text typed into a sub-agent card that is still waiting for its turn holds it once its turn comes", async () => {
  holds.length = 0;
  const { second } = queued_agents("q1", 60_000);
  type("no, use");
  type("no, use the staging script");
  assert.deepEqual(holds, ["q1-b"]);
  assert.equal(resolve_decision("q1-a", "q1-a", { approved: true, grant: "once", feedback: "" }), true);
  await wait(250);
  client.flushSync(() => props_of(submit_button()).onClick());
  assert.deepEqual(await second, { approved: false, grant: "once", feedback: "no, use the staging script" });
});

test("a waiting sub-agent card nobody touched, or that got only spaces, still runs out after the one before it", async () => {
  holds.length = 0;
  const { first, second } = queued_agents("q2", 120);
  type("  ");
  assert.equal((await first).expired, true);
  assert.equal((await second).expired, true);
  assert.deepEqual(holds, []);
});

test("typing into a card without a time limit sends no hold", () => {
  holds.length = 0;
  const { expires_at, ...open_ended } = command_of("plain", 0);
  for (const request of [{ ...open_ended, review: null }, { kind: "write", path: "a.ts", created: true, added: 1, removed: 0, diff: [], request_id: "write" }]) {
    client.flushSync(() => root.render(client.createElement(client.ApprovalCard, { key: request.request_id, chat_id: "q3", request, run: { agent_id: "b", run_id: "q3-b" } })));
    type("not this one");
  }
  assert.deepEqual(holds, []);
});
