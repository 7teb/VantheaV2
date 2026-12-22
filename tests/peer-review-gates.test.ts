import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ApprovalDecision, ApprovalRequest } from "../shared/approval.ts";
import type { PermissionMode } from "../shared/chat.ts";
import { agent_label } from "../shared/peer-notes.ts";
import { live_run } from "../electron/agents/live.ts";
import { cancel_agent, deploy_agent } from "../electron/agents/runner.ts";
import { chat_agents, get_agent, hold_message } from "../electron/agents/store.ts";
import { message_agent_tool } from "../electron/tools/agents/manage.ts";
import { message_peer_tool } from "../electron/tools/agents/message-peer.ts";
import { continue_agent_tool, deploy_agent_tool } from "../electron/tools/agents/start.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { block_until_abort, completed, events, model, project, reports, request, reviewer, scripts, settings, start_runner, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { review_stub, type ReviewStub } from "./review-stub.ts";

before(start_runner);

after(stop_runner);

const modes: PermissionMode[] = ["ask", "auto", "full"];

const tail = "TAIL-7c1e";

const long_text = (head: string) => `${head} ${"Context about the parser split and who owns which file. ".repeat(200)}${tail}`;

type MainCtx = { ctx: ToolContext; asked: ApprovalRequest[] };

const main_ctx = (chat_id: string, mode: PermissionMode, stub: ReviewStub, decision: ApprovalDecision = { approved: true, grant: "once", feedback: "" }): MainCtx => {
  const asked: ApprovalRequest[] = [];
  const ctx: ToolContext = {
    chat_id,
    turn_id: `turn-${chat_id}`,
    call_id: `call-${chat_id}`,
    project_root: project,
    user_request: "rework the parser",
    mode,
    profile: "main",
    model,
    image_fit: [],
    settings,
    signal: new AbortController().signal,
    progress: () => undefined,
    approve: async (entry) => {
      asked.push(entry);
      return decision;
    },
    side_model: async () => "",
    review: stub,
    message_main: null,
    send_peer: null, context: () => ({ used: 0, limit: 0, compact_at: null }), request: () => ({ messages: [], tools: [] }),
  };
  return { ctx, asked };
};

const parked = (run_id: string) => wait_for(() => events.some((event) => event.run_id === run_id && event.type === "context"));

const park = (chat_id: string, name: string, topic = "parser") => {
  scripts.set("park", block_until_abort);
  return deploy_agent(request("park", { chat_id, name, topic }));
};

const stop = async (agent_id: string, run_id: string) => {
  const agent = get_agent(agent_id);
  if (agent) {
    cancel_agent(agent);
  }
  await wait_for(() => live_run(run_id) === null);
};

for (const mode of modes) {
  test(`message_agent in ${mode} mode is delivered at once with the full text, without a review call or a card`, async () => {
    const chat_id = `chat-ma-${mode}`;
    const target = park(chat_id, "Lexer");
    await parked(target.run.run_id);
    const label = agent_label(target.agent.name, target.agent.agent_id);
    const stub = review_stub();
    const { ctx, asked } = main_ctx(chat_id, mode, stub);
    const text = long_text("Narrow the work to lexer.ts.");
    const result = await message_agent_tool.execute(ctx, { agent_id: label, text });
    assert.equal(result.status, "done");
    assert.equal(stub.calls.length, 0);
    assert.equal(asked.length, 0);
    assert.deepEqual(live_run(target.run.run_id)?.inbox.at(-1), { from: "main", text });
    await stop(target.agent.agent_id, target.run.run_id);
  });
}

test("message_agent to an agent that is not running fails without a review call", async () => {
  scripts.set("quick-ma", async () => completed({ content: "done" }));
  const done = deploy_agent(request("quick-ma", { chat_id: "chat-ma-done", name: "Quick" }));
  await wait_for(() => reports.some((report) => report.run_id === done.run.run_id));
  const stub = review_stub();
  const { ctx } = main_ctx("chat-ma-done", "auto", stub);
  const result = await message_agent_tool.execute(ctx, { agent_id: done.agent.agent_id, text: "hello" });
  assert.equal(result.status, "failed");
  assert.match(result.text, /is not running \(completed\)/);
  assert.equal(stub.calls.length, 0);
});

const deploy_args = (prompt: string, extra: Record<string, unknown> = {}) => ({
  name: "Docs",
  description: "writes the parser docs",
  topic: "parser",
  scope: [path.join(project, "docs", "parser.md"), "./src/parser/", "../outside/notes.md"],
  prompt,
  profile: "worker",
  fork_turns: "none",
  ...extra,
});

for (const mode of modes) {
  test(`deploy_agent in ${mode} mode starts the agent at once, without a review call or a card`, async () => {
    const chat_id = `chat-deploy-${mode}`;
    const turn_id = `turn-${chat_id}`;
    register_active(chat_id, turn_id, () => undefined, model, "");
    try {
      const prompt = long_text(`started ${mode}`);
      scripts.set(prompt, async () => completed({ content: "docs done" }));
      const stub = review_stub();
      const { ctx, asked } = main_ctx(chat_id, mode, stub);
      const result = await deploy_agent_tool.execute(ctx, deploy_args(prompt));
      assert.equal(result.status, "done", result.text);
      assert.equal(stub.calls.length, 0);
      assert.equal(asked.length, 0);
      const [agent] = chat_agents(chat_id);
      assert.deepEqual([agent?.topic, agent?.scope], ["parser", ["docs/parser.md", "src/parser", "../outside/notes.md"]]);
      assert.match(result.text, /topic parser\)\. It runs in the background/);
      const run_id = agent?.runs.at(-1)?.run_id ?? "";
      await wait_for(() => live_run(run_id) === null);
    } finally {
      unregister_active(chat_id, turn_id);
    }
  });
}

test("continue_agent in ask mode starts the run at once, without a review call or a card, and hands over the held answers", async () => {
  const chat_id = "chat-continue";
  scripts.set("quick-continue", async () => completed({ content: "first report" }));
  const done = deploy_agent(request("quick-continue", { chat_id, name: "Asker", topic: "parser" }));
  await wait_for(() => reports.some((report) => report.run_id === done.run.run_id));
  hold_message(done.agent.agent_id, {
    from: "peer",
    message_id: "msg_000000000001",
    sender_id: "agent_1a2b3c4d-0000-4000-8000-000000000000",
    sender_name: "Lexer",
    type: "answer",
    about: "tokens.ts",
    summary: "three kinds",
    text: "Ident, Number, Punct.",
    in_reply_to: "msg_000000000000",
  });
  const label = agent_label(done.agent.name, done.agent.agent_id);

  const stub = review_stub();
  const { ctx, asked } = main_ctx(chat_id, "ask", stub);
  const result = await continue_agent_tool.execute(ctx, { agent_id: label, prompt: "use the kept answer" });
  assert.equal(result.status, "done", result.text);
  assert.match(result.text, / 1 kept peer message\(s\) arrive at the start of this run\./);
  assert.equal(stub.calls.length, 0);
  assert.equal(asked.length, 0);
  const second = get_agent(done.agent.agent_id)?.runs.at(-1)?.run_id ?? "";
  await wait_for(() => reports.some((report) => report.run_id === second));
  assert.equal(get_agent(done.agent.agent_id)?.held.length, 0);
});

const peer_call = (id: string, to: string, text: string) => ({
  index: 0,
  id,
  name: "message_peer",
  arguments: JSON.stringify({ to, type: "info", about: "git push", summary: "You run the push", text }),
});

const one_call = (call: ReturnType<typeof peer_call>) => {
  let sent = false;
  return async () => {
    if (sent) {
      return completed({ content: "sender done" });
    }
    sent = true;
    return completed({ tool_calls: [call], finish_reason: "tool_calls" });
  };
};

const peer_end = (run_id: string) => events.find((event) => event.run_id === run_id && event.type === "tool_end" && event.view?.kind === "peer_message");

test("a message_peer in ask mode is delivered at once, without a review call, a card or an alert", async () => {
  tools.push(message_peer_tool);
  try {
    const chat_id = "chat-peer-direct";
    const target = park(chat_id, "Pusher");
    await parked(target.run.run_id);
    const label = agent_label(target.agent.name, target.agent.agent_id);
    const before = reviewer.calls.length;
    const text = long_text("B, you run the push for me.");
    scripts.set("direct sender", one_call(peer_call("p-direct", label, text)));
    const sender = deploy_agent(request("direct sender", { chat_id, name: "Sender", topic: "parser", mode: "ask" }));
    await wait_for(() => reports.some((report) => report.run_id === sender.run.run_id));
    assert.equal(reviewer.calls.length - before, 0);
    assert.ok(!events.some((event) => event.run_id === sender.run.run_id && event.type === "tool_approval"));
    const end = peer_end(sender.run.run_id);
    assert.equal(end?.type === "tool_end" ? end.status : "", "done");
    assert.equal(end?.type === "tool_end" && end.view?.kind === "peer_message" ? end.view.outcome : "", "queued");
    const inbox = live_run(target.run.run_id)?.inbox ?? [];
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0]?.from === "peer" ? inbox[0].text : "", text);
    await stop(target.agent.agent_id, target.run.run_id);
  } finally {
    tools.pop();
  }
});
