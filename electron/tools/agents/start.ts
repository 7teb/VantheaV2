import path from "node:path";
import type { AgentProfile, AgentSummary } from "../../../shared/ipc/work.ts";
import { fork_of, type Fork } from "../../agents/fork.ts";
import { label_of, profile_text, roster_entries } from "../../agents/roster.ts";
import { continue_agent, deploy_agent, ensure_capacity, ensure_continuable, find_agent_model, validate_without_tools } from "../../agents/runner.ts";
import { is_member, same_level } from "../../agents/team.ts";
import { resolve_effort } from "../../../shared/models.ts";
import { active_turn } from "../../turn/active.ts";
import { read_string } from "../browser/common.ts";
import { guarded } from "../fs/common.ts";
import { define_tool, ToolArgumentError, type ToolContext } from "../types.ts";
import { read_string_list } from "../web/args.ts";
import { agent_id_property, agent_view, owned_agent, read_agent_id, read_text, run_context } from "./common.ts";

export type ForkTurns = "all" | "none";

export type DeployArgs = {
  name: string;
  description: string;
  topic: string;
  scope: string[];
  prompt: string;
  profile: AgentProfile;
  without_tools: string[];
  model: string | null;
  effort: string | null;
  fork_turns: ForkTurns;
};

const one_line = (raw: Record<string, unknown>, key: string, max: number) => read_text(raw, key, 10_000).replace(/\s+/g, " ").slice(0, max);

const read_profile = (raw: Record<string, unknown>): AgentProfile => {
  if (raw.profile !== "explore" && raw.profile !== "worker" && raw.profile !== "lead") {
    throw new ToolArgumentError("profile must be explore, worker or lead");
  }
  return raw.profile;
};

const read_fork_turns = (raw: Record<string, unknown>): ForkTurns => {
  const value = read_string(raw, "fork_turns")?.trim().toLowerCase() || "all";
  if (value !== "all" && value !== "none") {
    throw new ToolArgumentError("fork_turns must be all or none");
  }
  return value;
};

export const parse_deploy = (raw: Record<string, unknown>, profile: (raw: Record<string, unknown>) => AgentProfile): DeployArgs => ({
  name: one_line(raw, "name", 120),
  description: one_line(raw, "description", 240),
  topic: read_text(raw, "topic").replace(/\s+/g, " "),
  scope: read_string_list(raw, "scope"),
  prompt: read_text(raw, "prompt"),
  profile: profile(raw),
  without_tools: read_string_list(raw, "without_tools"),
  model: read_string(raw, "model")?.trim() || null,
  effort: read_string(raw, "effort")?.trim() || null,
  fork_turns: read_fork_turns(raw),
});

const fork_override_text =
  "fork_turns all starts the agent on a copy of this conversation, which needs your model and effort. Leave model and effort out, or set fork_turns to none and write a complete standalone prompt.";

export const deploy_fork = (ctx: ToolContext, args: DeployArgs, inherits: boolean): Fork | null => {
  if (args.fork_turns === "none") {
    return null;
  }
  if (!inherits) {
    throw new Error(fork_override_text);
  }
  return fork_of(ctx.request());
};

export const scope_entry = (project_root: string, value: string): string => {
  const relative = path.isAbsolute(value) ? path.relative(project_root, value) : value;
  const inside = !relative.startsWith("..") && !path.isAbsolute(relative);
  const shown = (inside || !path.isAbsolute(value) ? relative : value).replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  return shown || ".";
};

export const running_peers = (agent: AgentSummary): string => {
  const running = roster_entries(agent.chat_id).filter((entry) => entry.running && entry.agent.agent_id !== agent.agent_id && same_level(entry.agent, agent));
  const team = is_member(agent);
  if (!running.length) {
    return team ? "No other member of your team is running." : "No other agent of this chat is running.";
  }
  const names = running.map((entry) => `${label_of(entry.agent)} (topic ${entry.agent.topic || "none"})`).join(", ");
  return team
    ? `Running members of your team: ${names}. Give related work the same topic word so those members coordinate directly.`
    : `Running agents of this chat: ${names}. Give related work the same topic word so those agents coordinate directly.`;
};

export const deploy_properties = {
  name: { type: "string", description: "Short name shown to the user." },
  description: { type: "string", description: "One line: what this agent is responsible for." },
  topic: { type: "string", description: "One word or short phrase for the area of work, for example parser or auth tests. Agents with the same topic coordinate directly; reuse the topic of running agents for related work." },
  scope: { type: "array", items: { type: "string" }, description: "Optional project paths (files or folders) this agent owns or works in. Agents whose scopes or written files overlap are introduced to each other." },
  prompt: {
    type: "string",
    description:
      "The task for this agent: the goal, what other agents own, constraints, and what the report must contain. With fork_turns all the agent has this conversation up to this call, so do not repeat what is in it. With fork_turns none it knows nothing else about this chat: write a complete standalone task with the relevant paths and facts.",
  },
  profile: {
    type: "string",
    enum: ["explore", "worker", "lead"],
    description:
      "explore is read-only and its file tools stay inside the project. worker can also edit files and run commands under the same permission checks as you, and is needed for anything outside the project folder. Neither profile has MCP or browser tools; keep that work yourself. lead has a worker's tools plus the agent tools for a team of its own: use it for a part of the work that splits into three or more related parallel tasks. It deploys explore and worker agents itself, you message only the lead, and cancelling it stops its team.",
  },
  without_tools: {
    type: "array",
    items: { type: "string" },
    description:
      "Optional tool names to remove from the chosen profile for this agent, for example [\"run_command\", \"run_bash\"] for a worker that may only read and edit files. It only removes tools the profile has; an unknown name fails with the profile's tool list. The agent never gets these tools, in this run and in every later run through continue_agent. Leave it out unless the user asks for it or the task clearly requires that the agent must not use a tool.",
  },
  model: { type: "string", description: "Exact model id from list_models, which also shows each model's price per 1M tokens. Defaults to your own model. Another model than yours needs fork_turns none." },
  effort: { type: "string", description: "Reasoning effort for that model. Defaults to yours. Another effort than yours needs fork_turns none." },
  fork_turns: {
    type: "string",
    enum: ["all", "none"],
    description:
      "How much of this conversation the agent starts with. all, the default, starts it on a copy of this conversation up to this call: the user's messages, your answers, your tool calls and their results. It then runs on your model and effort, so leave model and effort out. none starts it with only the prompt: use it for an agent on another model or effort, and for a task that should not see this conversation.",
  },
};

export const deploy_required = ["name", "description", "topic", "prompt", "profile"];

const effort_text = (effort: string) => (effort ? `, effort ${effort}` : "");

const deployed_text = (agent: AgentSummary, topic: string, effort: string, running: string): string =>
  agent.profile === "lead"
    ? `Deployed lead ${label_of(agent)} (id ${agent.agent_id}, model ${agent.model}${effort_text(effort)}, topic ${topic}). It runs in the background, deploys and directs its own team and reports once when its team is done; that report arrives automatically. ${running}`
    : `Deployed agent ${label_of(agent)} (id ${agent.agent_id}, ${profile_text(agent)}, model ${agent.model}${effort_text(effort)}, topic ${topic}). It runs in the background; its report arrives automatically when it finishes. ${running}`;

export const deploy_agent_tool = define_tool<DeployArgs>({
  spec: {
    name: "deploy_agent",
    description:
      "Start a focused sub-agent in the background and return at once. The agent has its own context, which starts as a copy of this conversation unless fork_turns is none. It works under this chat's permission mode, cannot talk to the user and cannot deploy agents. While it runs it sends you short updates with confirmed results, which arrive at the start of your next round; do not redo work an update says it covers. If you need one result early, ask for it in the prompt, for example to message you the file that defines X as soon as it finds it. The one exception is profile lead: a lead deploys and directs its own team of explore and worker agents, never another lead, and reports once for the whole team.",
    parameters: { type: "object", properties: deploy_properties, required: deploy_required, additionalProperties: false },
  },
  profiles: ["main"],
  concurrent: true,
  parse: (raw) => parse_deploy(raw, read_profile),
  run: (ctx, args) =>
    guarded(ctx, "deploy_agent", async () => {
      const parent = active_turn(ctx.chat_id);
      if (!parent || parent.message_id !== ctx.turn_id) {
        throw new Error("Agents can only be deployed from a running turn of this chat.");
      }
      ensure_capacity(ctx.chat_id);
      const model_id = args.model ?? parent.model.id;
      const model = await find_agent_model(model_id);
      const effort = resolve_effort(model, args.effort ?? parent.effort);
      const without_tools = validate_without_tools(args.profile, args.without_tools, ctx.settings, model);
      const scope = args.scope.map((entry) => scope_entry(ctx.project_root, entry));
      const fork = deploy_fork(ctx, args, model_id === parent.model.id && effort === resolve_effort(model, parent.effort));
      const started = deploy_agent({
        ...run_context(ctx, args.prompt),
        name: args.name,
        description: args.description,
        topic: args.topic,
        scope,
        profile: args.profile,
        without_tools,
        model,
        model_id,
        effort,
        ...(fork ? { fork } : {}),
      });
      return {
        status: "done",
        text: deployed_text(started.agent, args.topic, effort, running_peers(started.agent)),
        view: agent_view(started.agent, started.run),
      };
    }),
});

export const continue_agent_tool = define_tool<{ agent_id: string; prompt: string }>({
  spec: {
    name: "continue_agent",
    description:
      "Start another background run of an existing agent on its kept context and return at once. Use it when the same agent benefits from what it already found. It keeps its name, topic, scope, profile and model. Tools removed with without_tools stay removed. A lead continues with what it knows about its team and can continue its members. The main agent continues a lead, not the members of its team.",
    parameters: {
      type: "object",
      properties: {
        agent_id: agent_id_property,
        prompt: { type: "string", description: "The next complete instruction for this agent." },
      },
      required: ["agent_id", "prompt"],
      additionalProperties: false,
    },
  },
  profiles: ["main", "lead"],
  concurrent: true,
  parse: (raw) => ({ agent_id: read_agent_id(raw), prompt: read_text(raw, "prompt") }),
  run: (ctx, args) =>
    guarded(ctx, "continue_agent", async () => {
      const agent = owned_agent(ctx, args.agent_id, "continue_agent");
      ensure_continuable(agent, ctx.project_root);
      ensure_capacity(agent.chat_id);
      const peers = agent.held.filter((entry) => entry.from === "peer").length;
      const instructions = agent.held.length - peers;
      const started = await continue_agent(agent, run_context(ctx, args.prompt));
      const kept = [
        ...(peers ? [` ${peers} kept peer message(s) arrive at the start of this run.`] : []),
        ...(instructions ? [` ${instructions} instruction(s) of yours that it had not read when the app closed arrive before this task.`] : []),
      ].join("");
      return {
        status: "done",
        text: `Started run ${started.run.run_id} of agent ${agent.agent_id} ("${agent.name}") on its kept context.${kept} Its report arrives automatically when it finishes.`,
        view: agent_view(agent, started.run),
      };
    }),
});
