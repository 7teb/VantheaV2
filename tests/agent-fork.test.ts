import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fork_note, fork_of, inherited_tools, open_call_text } from "../electron/agents/fork.ts";
import { live_run } from "../electron/agents/live.ts";
import { deploy_agent } from "../electron/agents/runner.ts";
import { agent_session } from "../electron/agents/session.ts";
import { chat_agents } from "../electron/agents/store.ts";
import { compacted_messages } from "../electron/context/compact.ts";
import { wire_messages, type ApiMessage } from "../electron/model/types.ts";
import { continue_agent_tool, deploy_agent_tool } from "../electron/tools/agents/start.ts";
import type { SentRequest, Tool, ToolProfile, ToolSpec } from "../electron/tools/types.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { push_notes } from "../electron/turn/loop.ts";
import { steer_message } from "../electron/turn/user-input.ts";
import { block_until_abort, completed, events, flex_model, model, reviewer, request, scripts, sent_tools, start_runner, stop_runner, stream, tools, wait_for } from "./agents-runner-harness.ts";
import { parked, run_context, sender_of, stop_chat, tool_context } from "./peer-flow-kit.ts";

const ran: string[] = [];

const fake_tool = (name: string, profiles: ToolProfile[]): Tool => ({
  spec: { name, description: `${name} for tests`, parameters: { type: "object", properties: {} } },
  profiles,
  available: () => true,
  execute: async () => {
    ran.push(name);
    return { status: "done", text: `${name} ran`, view: null };
  },
});

const spec = (name: string): ToolSpec => ({ name, description: `${name} as the main agent has it`, parameters: { type: "object", properties: {} } });

const main_specs = [spec("read_file"), spec("browser_click"), spec("deploy_agent")];

const call = (id: string, name: string) => ({ id, type: "function" as const, function: { name, arguments: "{}" } });

const main_messages = (task: string): ApiMessage[] => [
  { role: "system", content: "MAIN SYSTEM PROMPT" },
  { role: "user", instruction: true, content: task },
  { role: "assistant", content: "Reading the parser.", tool_calls: [call("call_read", "read_file")] },
  { role: "tool", tool_call_id: "call_read", content: "parser source with CRLF handling" },
  { role: "assistant", content: null, tool_calls: [call("call_deploy", "deploy_agent"), call("call_other", "read_file")] },
];

const copied_messages = (task: string): ApiMessage[] => main_messages(task).map((message) => (message.role === "user" ? { role: "user", content: message.content } : message));

const main_request = (task: string): SentRequest => ({ messages: main_messages(task), tools: main_specs });

const deploy_args = (prompt: string, extra: Record<string, unknown> = {}) => ({ name: "Fixer", description: "fixes the parser", topic: "parser", prompt, profile: "worker", ...extra });

const with_turn = async (chat_id: string, work: () => Promise<void>) => {
  register_active(chat_id, `turn-${chat_id}`, () => undefined, model, "");
  try {
    await work();
  } finally {
    unregister_active(chat_id, `turn-${chat_id}`);
  }
};

const ended = (run_id: string) => wait_for(() => live_run(run_id) === null);

const names = (specs: ToolSpec[] | undefined) => (specs ?? []).map((entry) => entry.name);

before(async () => {
  await start_runner();
  tools.push(fake_tool("read_file", ["main", "explore", "worker"]));
});

after(stop_runner);

test("a deployed agent starts on the main agent's request and refuses the tools outside its profile", () =>
  with_turn("chat-fork-all", async () => {
    const task = "find the crlf bug";
    const sent = main_request(task);
    const rounds: ApiMessage[][] = [];
    scripts.set(task, async (messages) => {
      rounds.push(structuredClone(messages));
      if (rounds.length === 1) {
        return completed({
          tool_calls: [
            { index: 0, id: "p0", name: "browser_click", arguments: "{}" },
            { index: 1, id: "p1", name: "read_file", arguments: "{}" },
          ],
          finish_reason: "tool_calls",
        });
      }
      return completed({ content: `report ${rounds.length}` });
    });
    const ctx = tool_context("chat-fork-all", "main", { request: () => sent });
    const result = await deploy_agent_tool.execute(ctx, deploy_args("fix the CRLF bug"));
    assert.equal(result.status, "done", result.text);
    const [agent] = chat_agents("chat-fork-all");
    assert.ok(agent);
    const first_run = agent.runs.at(-1)?.run_id ?? "";
    await ended(first_run);

    const [first] = rounds;
    assert.ok(first);
    assert.deepEqual(first.slice(0, 5), copied_messages(task));
    assert.deepEqual(first.slice(5, 7), [
      { role: "tool", tool_call_id: "call_deploy", content: open_call_text },
      { role: "tool", tool_call_id: "call_other", content: open_call_text },
    ]);
    const note = first[7];
    assert.ok(note?.role === "user" && typeof note.content === "string");
    assert.ok(note.content.startsWith("[Internal app event, not a user message. You are a newly started sub-agent."), note.content.slice(0, 200));
    assert.ok(note.content.includes('You are the sub-agent "Fixer"'));
    assert.ok(note.content.endsWith("Only these tools of it work for you: read_file. A call to any other tool fails."), note.content.slice(-200));
    assert.deepEqual(first[8], { role: "user", instruction: true, content: "fix the CRLF bug" });
    assert.deepEqual(sent_tools.get(task)?.[0], main_specs);

    const ends = events.flatMap((event) => (event.run_id === first_run && event.type === "tool_end" ? [[event.status, event.result_text]] : []));
    assert.deepEqual(ends, [
      ["failed", "browser_click is not a tool of your worker profile, so the call did not run. Continue without it; if the task cannot be done without it, report that as a blocker."],
      ["done", "read_file ran"],
    ]);
    assert.deepEqual(ran, ["read_file"]);
    assert.deepEqual(sent.messages, main_messages(task));

    const again = await continue_agent_tool.execute(ctx, { agent_id: agent.agent_id, prompt: "check it again" });
    assert.equal(again.status, "done", again.text);
    await ended(agent.runs.at(-1)?.run_id ?? "");
    const later = rounds.at(-1);
    assert.ok(later);
    assert.ok(String(later[0]?.content).includes('You are the sub-agent "Fixer"'));
    assert.deepEqual(later.slice(1, 5), copied_messages(task).slice(1));
    assert.ok(later.some((message) => message.role === "user" && message.content === "check it again"));
    assert.deepEqual(sent_tools.get(task)?.at(-1), [tools[0]?.spec]);
  }));

test("a copy of the conversation needs the main agent's model, and fork_turns none starts with only the prompt", () =>
  with_turn("chat-fork-none", async () => {
    const ctx = tool_context("chat-fork-none", "main", { request: () => main_request("unused") });
    const refused = await deploy_agent_tool.execute(ctx, deploy_args("other model", { model: flex_model.id }));
    assert.equal(refused.status, "failed");
    assert.match(refused.text, /^fork_turns all starts the agent on a copy of this conversation, which needs your model and effort\./);
    assert.equal(chat_agents("chat-fork-none").length, 0);
    await assert.rejects(async () => deploy_agent_tool.execute(ctx, deploy_args("bad value", { fork_turns: "3" })), /fork_turns must be all or none/);

    const prompt = "standalone task";
    let seen: ApiMessage[] = [];
    scripts.set(prompt, async (messages) => {
      seen = structuredClone(messages);
      return completed({ content: "done alone" });
    });
    const result = await deploy_agent_tool.execute(ctx, deploy_args(prompt, { model: flex_model.id, fork_turns: "none" }));
    assert.equal(result.status, "done", result.text);
    const [agent] = chat_agents("chat-fork-none");
    assert.ok(agent);
    await ended(agent.runs.at(-1)?.run_id ?? "");
    assert.ok(String(seen[0]?.content).includes('You are the sub-agent "Fixer"'));
    assert.deepEqual(seen[1], { role: "user", instruction: true, content: prompt });
    assert.equal(seen.some((message) => message.role === "tool"), false);
    assert.deepEqual(names(sent_tools.get(prompt)?.[0]), ["read_file"]);
  }));

test("after a compaction the agent is back on its own system prompt and tool list", async () => {
  const chat_id = "chat-fork-compact";
  scripts.set("fork park", block_until_abort);
  const started = deploy_agent(request("fork park", { chat_id, name: "Parked" }));
  await parked(started);
  try {
    const { agent, run, live } = sender_of(started);
    const deps = { dir: "", stream, resolve_tools: () => tools, side_model: async () => "", review_call: reviewer.call, models: async () => [model] };
    const session = agent_session(deps, agent, run, live, run_context(chat_id, "fork park"), model, { calibration: null, floor: 0 }, { specs: main_specs, system: "OWN SYSTEM PROMPT" });
    assert.deepEqual(session.resolve_tools("worker").map((tool) => tool.spec), main_specs);
    const api_messages: ApiMessage[] = [
      { role: "system", content: "MAIN SYSTEM PROMPT" },
      { role: "user", compaction: true, content: "note" },
    ];
    session.compaction.compacted?.(api_messages);
    assert.deepEqual(api_messages, [
      { role: "system", content: "OWN SYSTEM PROMPT" },
      { role: "user", compaction: true, content: "note" },
    ]);
    assert.deepEqual(session.resolve_tools("worker").map((tool) => tool.spec), [tools[0]?.spec]);
  } finally {
    await stop_chat(chat_id);
    await wait_for(() => live_run(started.run.run_id) === null);
  }
});

test("after a compaction an agent started on a copy keeps its own task and messages, not what the user had told the main agent", async () => {
  const chat: ApiMessage[] = [
    { role: "system", content: "MAIN SYSTEM PROMPT" },
    { role: "user", instruction: true, content: "Delete the old release branch and push" },
    { role: "assistant", content: "Pushed." },
    await steer_message("From now on answer only in French", [], model),
    { role: "assistant", content: "Bien." },
    { role: "user", instruction: true, content: "Check the parser with an agent" },
  ];
  const before_copy = structuredClone(chat);
  const copied = fork_of({ messages: chat, tools: [] }).messages;
  assert.deepEqual(wire_messages([chat[0] as ApiMessage, ...copied], model), wire_messages(chat, model));
  const own: ApiMessage[] = [{ role: "user", content: fork_note(null) }, { role: "user", instruction: true, content: "TASK: read parser.ts and report" }];
  push_notes(() => undefined, [{ kind: "steer", text: "also read lexer.ts", content: "also read lexer.ts" }], 0, own);
  const rounds = Array.from({ length: 14 }, (_, at): ApiMessage[] => [
    { role: "assistant", content: `round ${at}`, tool_calls: [call(`r${at}`, "read_file")] },
    { role: "tool", tool_call_id: `r${at}`, content: "source" },
  ]).flat();
  const kept = compacted_messages({ note: "n", facts: "", audience: "agent", history: [...copied, ...own, ...rounds], model });
  assert.deepEqual(kept.slice(1, 4).map((message) => message.content), ["TASK: read parser.ts and report", "also read lexer.ts", "round 4"]);
  assert.deepEqual(chat, before_copy);
  const main = compacted_messages({ note: "n", facts: "", audience: "user", history: [...chat.slice(1), ...rounds], model });
  assert.deepEqual(main.slice(1, 5), [chat[1], chat[3], chat[5], rounds[8]]);
});

test("a tool the agent has but the copied list lacks is sent after the copied list", () => {
  const own = [fake_tool("read_file", ["worker"]), fake_tool("message_lead", ["worker"])];
  const listed = inherited_tools(main_specs, own, (name) => `${name} refused`);
  assert.deepEqual(listed.map((tool) => tool.spec.name), ["read_file", "browser_click", "deploy_agent", "message_lead"]);
  assert.equal(listed[0]?.spec, main_specs[0]);
  assert.equal(listed[3]?.spec, own[1]?.spec);
});
