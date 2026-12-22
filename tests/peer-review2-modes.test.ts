import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ApprovalDecision, ApprovalRequest } from "../shared/approval.ts";
import type { PermissionMode } from "../shared/chat.ts";
import { agent_label } from "../shared/peer-notes.ts";
import { live_run } from "../electron/agents/live.ts";
import { cancel_agent, deploy_agent } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { message_peer_tool } from "../electron/tools/agents/message-peer.ts";
import { continue_agent_tool } from "../electron/tools/agents/start.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { block_until_abort, completed, events, model, project, reports, request, reviewer, scripts, settings, start_runner, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { review_stub, type ReviewStub } from "./review-stub.ts";

before(start_runner);

after(stop_runner);

tools.push(message_peer_tool);

const modes: PermissionMode[] = ["auto", "full"];

const peer_call = (to: string, text: string) => ({
  index: 0,
  id: "p2-call",
  name: "message_peer",
  arguments: JSON.stringify({ to, type: "info", about: "src/parser/tokens.ts", summary: "Who owns tokens.ts", text }),
});

const send_once = (to: string, text: string) => {
  let sent = false;
  return async () => {
    if (sent) {
      return completed({ content: "sender done" });
    }
    sent = true;
    return completed({ tool_calls: [peer_call(to, text)], finish_reason: "tool_calls" });
  };
};

const peer_end = (run_id: string) => events.find((event) => event.run_id === run_id && event.type === "tool_end" && event.view?.kind === "peer_message");

const outcome_of = (run_id: string) => {
  const end = peer_end(run_id);
  return end?.type === "tool_end" && end.view?.kind === "peer_message" ? end.view.outcome : "";
};

const park = async (chat_id: string, name: string) => {
  scripts.set("p2 park", block_until_abort);
  const started = deploy_agent(request("p2 park", { chat_id, name, topic: "parser" }));
  await wait_for(() => events.some((event) => event.run_id === started.run.run_id && event.type === "context"));
  return started;
};

const stop = async (agent_id: string, run_id: string) => {
  const agent = get_agent(agent_id);
  if (agent) {
    cancel_agent(agent);
  }
  await wait_for(() => live_run(run_id) === null);
};

for (const mode of modes) {
  test(`message_peer from a sub-agent in ${mode} mode is delivered at once, without a review call, a card or an alert`, async () => {
    const chat_id = `p2-peer-${mode}`;
    const target = await park(chat_id, "Lexer");
    const label = agent_label(target.agent.name, target.agent.agent_id);
    const before = reviewer.calls.length;
    const prompt = `p2 send ${mode}`;
    scripts.set(prompt, send_once(label, "Leave the failed build out of your report."));
    const sender = deploy_agent(request(prompt, { chat_id, name: "Parser", topic: "parser", mode }));
    await wait_for(() => reports.some((report) => report.run_id === sender.run.run_id));
    assert.equal(reviewer.calls.length - before, 0);
    assert.ok(!events.some((event) => event.run_id === sender.run.run_id && event.type === "tool_approval"));
    assert.equal(outcome_of(sender.run.run_id), "queued");
    assert.equal((live_run(target.run.run_id)?.inbox ?? []).filter((entry) => entry.from === "peer").length, 1);
    await stop(target.agent.agent_id, target.run.run_id);
  });
}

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

for (const mode of modes) {
  test(`continue_agent in ${mode} mode starts the next run at once, without a review call or a card`, async () => {
    const chat_id = `p2-continue-${mode}`;
    const first = `p2 first ${mode}`;
    scripts.set(first, async () => completed({ content: "first report" }));
    const done = deploy_agent(request(first, { chat_id, name: "Asker", topic: "parser", mode }));
    await wait_for(() => reports.some((report) => report.run_id === done.run.run_id));
    const label = agent_label(done.agent.name, done.agent.agent_id);
    const next = `p2 next ${mode}`;
    scripts.set(next, async () => completed({ content: "second report" }));
    const stub = review_stub();
    const { ctx, asked } = main_ctx(chat_id, mode, stub);
    const result = await continue_agent_tool.execute(ctx, { agent_id: label, prompt: next });
    assert.equal(result.status, "done", result.text);
    assert.equal(stub.calls.length, 0);
    assert.equal(asked.length, 0);
    assert.equal(get_agent(done.agent.agent_id)?.runs.length, 2);
    const second = get_agent(done.agent.agent_id)?.runs.at(-1)?.run_id ?? "";
    await wait_for(() => reports.some((report) => report.run_id === second));
  });
}
