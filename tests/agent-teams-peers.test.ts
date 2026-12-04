import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { StartedRun } from "../electron/agents/runner.ts";
import { live_run } from "../electron/agents/live.ts";
import { send_peer } from "../electron/agents/peers.ts";
import { take_team_notes } from "../electron/agents/reports.ts";
import { deploy_agent } from "../electron/agents/runner.ts";
import { list_agents_tool } from "../electron/tools/agents/list.ts";
import type { Tool } from "../electron/tools/types.ts";
import { block_until_abort, request, scripts, stop_runner, tools, wait_for, type Script } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, deploy_member, has_text, live_of, main_context, rounds_of, settle_chat, start_team_runner } from "./agent-teams-kit.ts";
import { allowed_peer_tool, calls, label, parked, peer_request, sender_of } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

const writes: Tool = {
  spec: { name: "tp_write", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async (_ctx, raw) => ({ status: "done", text: "wrote", view: { kind: "edit", path: String(raw.path), created: false, added: 1, removed: 0, diff: [] } }),
};

const idles: Tool = {
  spec: { name: "tp_idle", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async () => ({ status: "done", text: "idle", view: null }),
};

tools.push(allowed_peer_tool, writes, idles);

scripts.set("tp park", block_until_abort);

const inbox_size = (started: StartedRun) => live_of(started)?.inbox.length ?? 0;

const send = (from: StartedRun, to: StartedRun, text: string) => send_peer(sender_of(from), peer_request(to.agent.agent_id, "info", text));

const two_teams = async (chat_id: string) => {
  const alpha = deploy_lead(chat_id, "tp park", { name: "Alpha" });
  const beta = deploy_lead(chat_id, "tp park", { name: "Beta" });
  const solo = deploy_agent(request("tp park", { chat_id, name: "Solo" }));
  await parked(alpha, beta, solo);
  const a1 = deploy_member(alpha, "tp park", { name: "A1" });
  const a2 = deploy_member(alpha, "tp park", { name: "A2" });
  const b1 = deploy_member(beta, "tp park", { name: "B1" });
  const b2 = deploy_member(beta, "tp park", { name: "B2" });
  await parked(a1, a2, b1, b2);
  return { alpha, beta, solo, a1, a2, b1, b2 };
};

test("message_peer reaches only the sender's level and names the route for everything else", async () => {
  const chat_id = "tp-levels";
  const { alpha, beta, solo, a1, a2, b1 } = await two_teams(chat_id);
  const question = await send_peer(sender_of(a1), peer_request(a2.agent.agent_id, "question", "who owns ci.yml?"));
  assert.equal(question.status, "done");
  const message_id = question.view?.kind === "peer_message" ? question.view.message_id : "";
  const answered = await send_peer(sender_of(a2), peer_request(a1.agent.agent_id, "answer", "A2 owns it", message_id));
  assert.equal(answered.status, "done");
  const refused: [StartedRun, StartedRun, RegExp][] = [
    [a1, b1, /is not in your team, so message_peer cannot reach it\. Tell your lead with message_lead; the leads settle it\./],
    [a1, solo, /is not in your team, so message_peer cannot reach it/],
    [a1, alpha, /is your lead, not a peer; reach it with message_lead\./],
    [a1, beta, /is not in your team, so message_peer cannot reach it/],
    [alpha, a1, /is a member of your team; instruct it with message_agent\./],
    [alpha, b1, new RegExp(`is a member of the team of ${label(beta)}, so message_peer cannot reach it\\. Message its lead ${label(beta)} instead\\.`)],
    [solo, b1, new RegExp(`is a member of the team of ${label(beta)}`)],
  ];
  for (const [from, to, text] of refused) {
    const before_size = inbox_size(to);
    const result = await send(from, to, "do you need ci.yml?");
    assert.equal(result.status, "failed", `${from.agent.name} → ${to.agent.name}`);
    assert.match(result.text, text);
    assert.equal(result.view, null);
    assert.equal(inbox_size(to), before_size, `${from.agent.name} → ${to.agent.name}`);
  }
  for (const [from, to] of [[alpha, beta], [alpha, solo], [solo, alpha]] as const) {
    assert.equal((await send(from, to, "alpha owns the parser")).status, "done", `${from.agent.name} → ${to.agent.name}`);
  }
  await settle_chat(chat_id);
});

const lines_of = (text: string) => text.split("\n").slice(1);

test("rosters show each agent its own level and team, the main agent everything", async () => {
  const chat_id = "tp-roster";
  const { alpha, beta, solo, a1, a2, b1, b2 } = await two_teams(chat_id);
  scripts.set("tp late member", block_until_abort);
  const b3 = deploy_member(beta, "tp late member", { name: "B3" });
  await parked(b3);
  const member_roster = rounds_of("tp late member")[0]?.messages.flatMap((message) => (typeof message.content === "string" && message.content.includes("Your team at") ? [message.content] : [])) ?? [];
  assert.equal(member_roster.length, 1);
  const shown = member_roster[0] ?? "";
  assert.match(shown, new RegExp(`Your team at \\d\\d:\\d\\d\\. ${label(beta)} leads it; reach your lead with message_lead\\.`));
  for (const visible of [beta, b1, b2]) {
    assert.ok(shown.includes(label(visible)), visible.agent.name);
  }
  assert.ok(shown.includes(`${label(beta)} (your lead)`));
  for (const hidden of [alpha, a1, a2, solo]) {
    assert.equal(shown.includes(label(hidden)), false, hidden.agent.name);
  }
  const lead_view = (await list_agents_tool.execute(agent_context(alpha, "lead"), {})).text;
  assert.match(lead_view, /^Agents around you at \d\d:\d\d\. You lead a team/);
  assert.ok(lead_view.includes(`${label(a1)} (your team)`) && lead_view.includes(`${label(a2)} (your team)`));
  for (const visible of [beta, solo]) {
    assert.ok(lead_view.includes(label(visible)), visible.agent.name);
  }
  for (const hidden of [b1, b2, b3]) {
    assert.equal(lead_view.includes(label(hidden)), false, hidden.agent.name);
  }
  const main_view = (await list_agents_tool.execute(main_context(chat_id), {})).text;
  assert.equal(lines_of(main_view).length, 8);
  for (const member of [a1, a2]) {
    assert.ok(main_view.includes(`${label(member)}, topic none, team of ${label(alpha)}`), member.agent.name);
  }
  assert.ok(main_view.includes(`${label(alpha)}, topic none, team of 2, 2 running`));
  const solo_view = (await list_agents_tool.execute(agent_context(solo, "worker"), {})).text;
  assert.deepEqual(lines_of(solo_view).length, 3);
  for (const hidden of [a1, a2, b1, b2, b3]) {
    assert.equal(solo_view.includes(label(hidden)), false, hidden.agent.name);
  }
  await settle_chat(chat_id);
});

const write_then_idle = (file: string, partner: () => StartedRun): Script => {
  let round = 0;
  return async (messages, signal) => {
    round += 1;
    if (round === 1) {
      return calls(["tp_write", { path: file }]);
    }
    if (round === 2) {
      await wait_for(() => (live_run(partner().run.run_id)?.transcript.steps ?? []).some((step) => step.kind === "tool" && step.name === "tp_write" && step.status === "done"));
      return calls(["tp_idle", {}]);
    }
    if (round <= 4) {
      return calls(["tp_idle", {}]);
    }
    return block_until_abort(messages, signal);
  };
};

const overlap_notes_of = (prompt: string) => [
  ...new Set(rounds_of(prompt).flatMap((round) => round.messages.flatMap((message) => (typeof message.content === "string" && message.content.includes("Overlap with") ? [message.content] : [])))),
];

const digests = (lead: StartedRun) => take_team_notes(lead.agent.agent_id).filter((note) => note.kind === "notice" && note.notice === "peer_digest");

test("an overlap across teams names the route and gives each lead one digest line, an overlap inside a team none", async () => {
  const chat_id = "tp-overlap";
  const alpha = deploy_lead(chat_id, "tp park", { name: "Alpha" });
  const beta = deploy_lead(chat_id, "tp park", { name: "Beta" });
  const gamma = deploy_lead(chat_id, "tp park", { name: "Gamma" });
  await parked(alpha, beta, gamma);
  const handles: Record<string, StartedRun> = {};
  scripts.set("tp writer a", write_then_idle("src/shared.ts", () => handles.b as StartedRun));
  scripts.set("tp writer b", write_then_idle("src/shared.ts", () => handles.a as StartedRun));
  scripts.set("tp writer c", write_then_idle("src/own.ts", () => handles.d as StartedRun));
  scripts.set("tp writer d", write_then_idle("src/own.ts", () => handles.c as StartedRun));
  handles.a = deploy_member(alpha, "tp writer a", { name: "WA" });
  handles.b = deploy_member(beta, "tp writer b", { name: "WB" });
  handles.c = deploy_member(gamma, "tp writer c", { name: "WC" });
  handles.d = deploy_member(gamma, "tp writer d", { name: "WD" });
  await wait_for(() => ["tp writer a", "tp writer b", "tp writer c", "tp writer d"].every((prompt) => rounds_of(prompt).length >= 5));
  const across = overlap_notes_of("tp writer a");
  assert.equal(across.length, 1);
  assert.ok(across[0]?.includes(`${label(handles.b)} is not in your team and you cannot message it. Tell your lead with message_lead; the leads settle who changes what.`));
  assert.ok(overlap_notes_of("tp writer b")[0]?.includes(`${label(handles.a)} is not in your team and you cannot message it.`));
  const alpha_lines = digests(alpha);
  assert.equal(alpha_lines.length, 1);
  assert.equal(alpha_lines[0]?.text, `Overlap between ${label(handles.a)} and ${label(handles.b)} of the team of ${label(beta)}: ${label(handles.a)} and ${label(handles.b)} both wrote src/shared.ts.`);
  assert.equal(digests(beta).length, 1);
  const inside = overlap_notes_of("tp writer c");
  assert.equal(inside.length, 1);
  assert.ok(inside[0]?.includes(`Agree with ${label(handles.d)} on who changes what, with message_peer.`));
  assert.ok(has_text(rounds_of("tp writer c").at(-1)?.messages ?? [], "you and"));
  assert.deepEqual(digests(gamma), []);
  await settle_chat(chat_id);
});
