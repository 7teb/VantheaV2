import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApprovalDecision, HumanDecision } from "../shared/approval.ts";
import type { PermissionMode } from "../shared/chat.ts";
import type { CommandDecision } from "../electron/permissions/decide.ts";
import { clear_mcp_chat, record_grant } from "../electron/mcp/grants.ts";
import { decide, set_command_gate, type McpCall } from "../electron/tools/mcp/decide.ts";
import { mcp_review } from "../electron/tools/mcp/overseer.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { answer, review_stub, type ReviewStub } from "./review-stub.ts";
import { tool_model } from "./tool-model.ts";

const context = (mode: PermissionMode, chat_id = "chat-a", stub: ReviewStub = review_stub()): ToolContext => ({
  chat_id,
  turn_id: "turn",
  call_id: "call",
  project_root: "",
  user_request: "look at the binary",
  mode,
  profile: "main",
  model: tool_model,
  image_fit: [],
  settings: { custom_instructions: "" } as ToolContext["settings"],
  signal: new AbortController().signal,
  progress: () => undefined,
  approve: async (): Promise<ApprovalDecision> => ({ approved: true, grant: "once", feedback: "" }),
  side_model: async () => "",
  review: stub,
  message_main: null, send_peer: null, context: () => ({ used: 0, limit: 0, compact_at: null }), request: () => ({ messages: [], tools: [] }),
});

const call = (extra: Partial<McpCall> = {}): McpCall => ({ server: "ce", tool: "write_memory", shell: false, args: {}, skip_review: false, ...extra });

const gate_decision = (action: CommandDecision["action"], reason = ""): CommandDecision => ({
  action, reason, record: null, note: null, grant_prefix: null, plan: false, pins: [], source_hash: "", seen: new Set(),
});

test("every MCP tool call runs in full mode, asks in ask mode and is reviewed in auto mode", async () => {
  const calls = [call({ tool: "read_memory" }), call({ tool: "rename" }), call(), call({ tool: "run_command", shell: true })];
  const stub = review_stub(calls.map(() => answer("allow")));
  for (const target of calls) {
    assert.equal((await decide(target, context("full"), mcp_review)).kind, "run", target.tool);
    assert.equal((await decide(target, context("ask"), mcp_review)).kind, "ask", target.tool);
    assert.equal((await decide(target, context("auto", "chat-all", stub), mcp_review)).kind, "run", target.tool);
  }
  assert.equal(stub.calls.length, calls.length);
  assert.deepEqual(stub.records.map((record) => record.tool), calls.map((target) => `mcp:ce/${target.tool}`));
});

test("the review decides in auto mode whether a call asks or is denied", async () => {
  const flagged = await decide(call(), context("auto", "chat-sc2", review_stub([answer("review", "patches memory")])), mcp_review);
  assert.equal(flagged.kind, "ask");
  assert.equal(flagged.kind === "ask" ? flagged.note?.reason : "", "patches memory");
  const denied = await decide(call(), context("auto", "chat-sc3", review_stub([answer("deny", "writes the protected file")])), mcp_review);
  assert.equal(denied.kind, "denied");
  assert.match(denied.kind === "denied" ? denied.reason : "", /^Denied by the automatic review\. The tool call did not run\./);
});

test("in auto mode a chat or session grant turns a model review into allow, never a deny", async () => {
  record_grant("chat-granted", call(), "chat");
  const granted = await decide(call(), context("auto", "chat-granted", review_stub([answer("review")])), mcp_review);
  assert.equal(granted.kind, "run");
  assert.equal(granted.kind === "run" ? granted.record?.granted : false, true);
  assert.equal((await decide(call(), context("auto", "chat-granted", review_stub([answer("deny")])), mcp_review)).kind, "denied");
  clear_mcp_chat("chat-granted");
});

test("a chat grant covers one tool and a server grant every tool of the server, only in that chat", async () => {
  record_grant("chat-grant", call(), "once");
  assert.equal((await decide(call(), context("ask", "chat-grant"), mcp_review)).kind, "ask");
  record_grant("chat-grant", call(), "chat");
  assert.equal((await decide(call(), context("ask", "chat-grant"), mcp_review)).kind, "run");
  assert.equal((await decide(call({ tool: "rename" }), context("ask", "chat-grant"), mcp_review)).kind, "ask");
  record_grant("chat-grant", call(), "session");
  assert.equal((await decide(call({ tool: "rename" }), context("ask", "chat-grant"), mcp_review)).kind, "run");
  assert.equal((await decide(call({ tool: "run_command", shell: true }), context("ask", "chat-grant"), mcp_review)).kind, "ask");
  assert.equal((await decide(call({ server: "ida" }), context("ask", "chat-grant"), mcp_review)).kind, "ask");
  assert.equal((await decide(call(), context("ask", "chat-other"), mcp_review)).kind, "ask");
  clear_mcp_chat("chat-grant");
  assert.equal((await decide(call(), context("ask", "chat-grant"), mcp_review)).kind, "ask");
});

test("shell tools go through the command gate, are never granted, and a deny text passes through once", async () => {
  const shell = call({ shell: true, args: { command: "format c:" } });
  assert.deepEqual(await decide(shell, context("full"), mcp_review), { kind: "block", reason: "The command policy is not initialized, shell MCP tools cannot run." });
  const seen: string[] = [];
  let next = gate_decision("block", "Original command-policy reason.");
  set_command_gate(async (command) => {
    seen.push(command);
    return next;
  });
  assert.equal((await decide(shell, context("full"), mcp_review)).kind, "block");
  assert.deepEqual(seen, ["format c:"]);
  next = { ...gate_decision("ask"), note: { id: "r", source: "model", reason: "Original command-policy reason.", rule_source: "none", rule: "" } };
  record_grant("chat-a", shell, "session");
  assert.equal((await decide(shell, context("full"), mcp_review)).kind, "ask");
  const asked = await decide(shell, context("auto"), mcp_review);
  assert.equal(asked.kind === "ask" ? asked.note?.reason : "", "Original command-policy reason.");
  next = gate_decision("deny", "Denied by the automatic review. The command did not run.");
  assert.deepEqual(await decide(shell, context("auto"), mcp_review), { kind: "denied", reason: "Denied by the automatic review. The command did not run." });
  next = gate_decision("run");
  assert.equal((await decide(call({ shell: true, args: { arguments: ["format", "c:"] } }), context("auto"), mcp_review)).kind, "run");
  assert.equal(seen.at(-1), "format c:\nformat\nc:");
});

test("a server set to skip review runs every tool in every mode without the reviewer, and its shell tools only meet the command policy in full mode", async () => {
  const stub = review_stub();
  for (const mode of ["ask", "auto", "full"] as const) {
    assert.equal((await decide(call({ skip_review: true }), context(mode, `chat-skip-${mode}`, stub), mcp_review)).kind, "run", mode);
  }
  assert.equal(stub.calls.length, 0);
  const modes: string[] = [];
  set_command_gate(async (_command, ctx) => {
    modes.push(ctx.mode);
    return gate_decision("block", "Deletes the Windows folder.");
  });
  const shell = call({ shell: true, args: { command: "Remove-Item C:\\Windows -Recurse" }, skip_review: true });
  assert.deepEqual(await decide(shell, context("ask"), mcp_review), { kind: "block", reason: "Blocked by the command policy: Deletes the Windows folder." });
  assert.deepEqual(modes, ["full"]);
});

test("a call the user denied before goes to the classifier, which sees the denial", async () => {
  const target = call({ args: { path: "a.bin" } });
  const denial: HumanDecision = {
    id: "d1", at: 1, actor: "main", tool: "mcp:ce/write_memory", subject: JSON.stringify(target.args, null, 2), cwd: "", approved: false, grant: "once", feedback: "not that file", reason: "",
  };
  const stub = review_stub([answer("deny", "the user denied writing a.bin", { workaround_of: "d1" })]);
  const ctx: ToolContext = { ...context("auto", "chat-denied", stub), human_decisions: async () => [denial] };
  const verdict = await decide(target, ctx, mcp_review);
  assert.equal(stub.calls.length, 1);
  assert.match(stub.calls[0]?.parts.map((part) => part.text).join("") ?? "", /"status":"denied by the user","reason":"","feedback":"not that file","human_spoke_since":true/);
  assert.equal(verdict.kind, "denied");
});
