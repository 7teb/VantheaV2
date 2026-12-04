import path from "node:path";
import type { ModelEntry } from "../shared/models.ts";
import { live_run, live_runs } from "../electron/agents/live.ts";
import { current_run } from "../electron/agents/records.ts";
import { cancel_agent, deploy_agent, init_agents, type DeployRequest, type StartedRun } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import type { ToolContext, ToolProfile } from "../electron/tools/types.ts";
import type { StreamFn } from "../electron/turn/session.ts";
import { flex_model, model, request, reviewer, root, start_runner, stream, tools, wait_for } from "./agents-runner-harness.ts";
import { tool_context } from "./peer-flow-kit.ts";
import { answer, review_stub } from "./review-stub.ts";

export const effort_model: ModelEntry = { ...model, id: "test/effort-model", efforts: ["low", "high"], default_effort: "low" };

export type Seen = { system: string; tools: string[]; messages: ApiMessage[] };

export const seen = new Map<string, Seen[]>();

const prompt_of = (messages: ApiMessage[]): string => {
  const user = messages.find((message) => message.role === "user");
  return typeof user?.content === "string" ? user.content : "";
};

const capturing: StreamFn = async (round, callbacks, signal, transport) => {
  const prompt = prompt_of(round.messages);
  const system = round.messages[0]?.role === "system" && typeof round.messages[0].content === "string" ? round.messages[0].content : "";
  seen.set(prompt, [...(seen.get(prompt) ?? []), { system, tools: round.tools.map((tool) => tool.name), messages: round.messages.map((message) => ({ ...message })) }]);
  return stream(round, callbacks, signal, transport);
};

export const init_team_agents = () =>
  init_agents({
    dir: path.join(root, "agents"),
    stream: capturing,
    resolve_tools: () => tools,
    side_model: async () => "",
    review_call: reviewer.call,
    models: async () => [model, flex_model, effort_model],
  });

export const start_team_runner = async (): Promise<void> => {
  await start_runner();
  await init_team_agents();
};

export const rounds_of = (prompt: string): Seen[] => seen.get(prompt) ?? [];

export const texts = (messages: ApiMessage[]): string[] => messages.flatMap((message) => (typeof message.content === "string" ? [message.content] : []));

export const has_text = (messages: ApiMessage[], needle: string): boolean => texts(messages).some((text) => text.includes(needle));

export const lead_request = (chat_id: string, prompt: string, over: Partial<DeployRequest> = {}): DeployRequest =>
  request(prompt, { chat_id, name: "Lead", profile: "lead", parent_call_id: "lead-call", ...over });

export const deploy_lead = (chat_id: string, prompt: string, over: Partial<DeployRequest> = {}): StartedRun => deploy_agent(lead_request(chat_id, prompt, over));

export const deploy_member = (lead: StartedRun, prompt: string, over: Partial<DeployRequest> = {}): StartedRun =>
  deploy_agent(request(prompt, { chat_id: lead.agent.chat_id, name: "Member", lead_id: lead.agent.agent_id, parent_call_id: "lead-call", ...over }));

export const agent_context = (started: StartedRun, profile: ToolProfile, over: Partial<ToolContext> = {}): ToolContext =>
  tool_context(started.agent.chat_id, profile, {
    turn_id: "parent-msg",
    review: review_stub([answer("allow")], { id: started.agent.agent_id, name: started.agent.name, kind: "agent" }),
    ...over,
  });

export const main_context = (chat_id: string, over: Partial<ToolContext> = {}): ToolContext => tool_context(chat_id, "main", over);

export const running = (started: StartedRun): boolean => {
  const agent = get_agent(started.agent.agent_id);
  return agent ? current_run(agent)?.status === "running" : false;
};

export const status_of = (started: StartedRun): string => {
  const agent = get_agent(started.agent.agent_id);
  return (agent ? current_run(agent)?.status : null) ?? "missing";
};

export const live_of = (started: StartedRun) => {
  const agent = get_agent(started.agent.agent_id);
  const run = agent ? current_run(agent) : null;
  return run ? live_run(run.run_id) : null;
};

export const settle_chat = async (chat_id: string): Promise<void> => {
  for (const live of live_runs().filter((entry) => entry.chat_id === chat_id)) {
    const agent = get_agent(live.agent_id);
    if (agent) {
      cancel_agent(agent);
    }
  }
  await wait_for(() => live_runs().every((live) => live.chat_id !== chat_id));
};
