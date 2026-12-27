import { deploy_agent, ensure_capacity, type DeployRequest, type StartedRun } from "../../agents/runner.ts";
import { label_of, profile_text, speed_text } from "../../agents/roster.ts";
import type { AgentProfile } from "../../../shared/ipc/work.ts";
import type { ToolView } from "../../../shared/tool-view.ts";
import { error_text } from "../../storage/coerce.ts";
import { read_boolean, read_string } from "../browser/common.ts";
import { guarded } from "../fs/common.ts";
import { define_tool, ToolArgumentError, type Tool, type ToolContext, type ToolProfile } from "../types.ts";
import { deploy_request, lead_deployer, main_deployer, type Deployer } from "./deploy-request.ts";
import { deploy_required, parse_deploy, read_profile, running_peers, type DeployArgs } from "./start.ts";
import { read_member_profile } from "./team-deploy.ts";

type GroupArgs = { shared: string; agents: DeployArgs[] };

type GroupKind = {
  profile: ToolProfile;
  description: string;
  properties: Record<string, unknown>;
  read_profile: (raw: Record<string, unknown>) => AgentProfile;
  deployer: (ctx: ToolContext) => Promise<Deployer>;
  started: (count: number) => string;
};

const as_deploy_agent = "As in deploy_agent.";

const entry_properties = (profiles: AgentProfile[]) => ({
  name: { type: "string", description: "Short name shown to the user, different for each agent." },
  description: { type: "string", description: "One line: what this agent is responsible for." },
  topic: { type: "string", description: "Area of work. Agents with the same topic coordinate directly, so give agents that work on one thing the same topic." },
  scope: { type: "array", items: { type: "string" }, description: "Optional project paths (files or folders) this agent owns." },
  prompt: { type: "string", description: "Only what is this agent's own: its task, what it owns and what its report must contain. Do not repeat what is in shared." },
  profile: { type: "string", enum: profiles, description: as_deploy_agent },
  without_tools: { type: "array", items: { type: "string" }, description: as_deploy_agent },
  model: { type: "string", description: `${as_deploy_agent} Another model than yours needs fork_turns none.` },
  effort: { type: "string", description: `${as_deploy_agent} Another effort than yours needs fork_turns none.` },
  fork_turns: { type: "string", enum: ["all", "none"], description: `${as_deploy_agent} With none this agent knows only shared and its prompt.` },
});

const numbered = (at: number, raw: unknown): string => {
  const name = typeof raw === "object" && raw !== null && "name" in raw && typeof raw.name === "string" ? raw.name.trim() : "";
  return name ? `agents[${at}] (${name})` : `agents[${at}]`;
};

const all_failed = (problems: string[]): string => `No agent was started. Fix the list and call deploy_agents again:\n${problems.map((problem) => `- ${problem}`).join("\n")}`;

const parse_entry = (raw: unknown, kind: GroupKind): DeployArgs => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ToolArgumentError("must be an object");
  }
  const entry = raw as Record<string, unknown>;
  return { ...parse_deploy(entry, kind.read_profile), fast: "fast" in kind.properties && read_boolean(entry, "fast", false) };
};

const parse_group = (raw: Record<string, unknown>, kind: GroupKind): GroupArgs => {
  if (!Array.isArray(raw.agents) || raw.agents.length < 2) {
    throw new ToolArgumentError("agents must be a list of at least two agents; use deploy_agent for a single one");
  }
  const problems: string[] = [];
  const agents = raw.agents.flatMap((entry, at) => {
    try {
      return [parse_entry(entry, kind)];
    } catch (error) {
      if (!(error instanceof ToolArgumentError)) {
        throw error;
      }
      problems.push(`${numbered(at, entry)}: ${error.message}`);
      return [];
    }
  });
  if (problems.length) {
    throw new ToolArgumentError(all_failed(problems));
  }
  return { shared: read_string(raw, "shared")?.trim() ?? "", agents };
};

const group_prompt = (args: GroupArgs, own: DeployArgs): string =>
  args.shared ? `For all ${args.agents.length} agents started together (${args.agents.map((agent) => agent.name).join(", ")}):\n\n${args.shared}\n\nYour own task, ${own.name}:\n\n${own.prompt}` : own.prompt;

const prepare = async (ctx: ToolContext, args: GroupArgs, from: Deployer): Promise<DeployRequest[]> => {
  const settled = await Promise.allSettled(args.agents.map((agent) => deploy_request(ctx, agent, from, group_prompt(args, agent))));
  const problems = settled.flatMap((entry, at) => (entry.status === "rejected" ? [`${numbered(at, args.agents[at])}: ${error_text(entry.reason)}`] : []));
  if (problems.length) {
    throw new Error(all_failed(problems));
  }
  return settled.flatMap((entry) => (entry.status === "fulfilled" ? [entry.value] : []));
};

const started_line = ({ agent }: StartedRun): string =>
  `- ${label_of(agent)} (id ${agent.agent_id}, ${profile_text(agent)}, model ${speed_text(agent)}${agent.effort ? `, effort ${agent.effort}` : ""}, topic ${agent.topic})`;

const group_view = (started: StartedRun[]): ToolView => ({
  kind: "agents",
  agents: started.map(({ agent, run }) => ({ agent_id: agent.agent_id, run_id: run.run_id, name: agent.name, topic: agent.topic, lead: agent.profile === "lead" })),
});

const group_tool = (kind: GroupKind): Tool =>
  define_tool<GroupArgs>({
    spec: {
      name: "deploy_agents",
      description: kind.description,
      parameters: {
        type: "object",
        properties: {
          shared: {
            type: "string",
            description:
              "What every agent of the group must know, written once: the goal, who owns what, common names and interfaces, constraints. The app puts it in front of each agent's own prompt. Leave it out when the agents have nothing in common.",
          },
          agents: {
            type: "array",
            minItems: 2,
            description: "The agents to start, one entry each.",
            items: { type: "object", properties: kind.properties, required: deploy_required, additionalProperties: false },
          },
        },
        required: ["agents"],
        additionalProperties: false,
      },
    },
    profiles: [kind.profile],
    concurrent: true,
    parse: (raw) => parse_group(raw, kind),
    run: (ctx, args) =>
      guarded(ctx, "deploy_agents", async () => {
        const from = await kind.deployer(ctx);
        const requests = await prepare(ctx, args, from);
        ctx.signal.throwIfAborted();
        ensure_capacity(ctx.chat_id, requests.length);
        const started = requests.map(deploy_agent);
        const ids = started.map((entry) => entry.agent.agent_id);
        const [first] = started;
        return {
          status: "done",
          text: [kind.started(started.length), ...started.map(started_line), ...(first ? [running_peers(first.agent, ids)] : [])].join("\n"),
          view: group_view(started),
        };
      }),
  });

const group_text =
  "Start two or more agents that work side by side with one call. Use it instead of several deploy_agent calls whenever you start more than one agent: nothing starts until the whole list is written, then all of them start at the same moment, and each one sees the others from its first step and can message them. Write what all of them need once in shared, so each prompt holds only that agent's own task. The list is all or nothing: when one entry is wrong or the group does not fit under the limit of running agents, none is started and the error names every problem. It is not for an agent that needs another agent's finished result: start that one when the result is there.";

export const deploy_agents_tool = group_tool({
  profile: "main",
  description: `${group_text} Everything else works as in deploy_agent.`,
  properties: {
    ...entry_properties(["explore", "worker", "lead"]),
    fast: { type: "boolean", description: `${as_deploy_agent} Only after the user's clear yes for this agent.` },
  },
  read_profile,
  deployer: main_deployer,
  started: (count) => `Deployed ${count} agents together. They run in the background and see each other in their roster; each report arrives automatically when that agent finishes.`,
});

export const deploy_members_tool = group_tool({
  profile: "lead",
  description: `${group_text} The agents become members of your team. Everything else works as in deploy_agent.`,
  properties: entry_properties(["explore", "worker"]),
  read_profile: read_member_profile,
  deployer: lead_deployer,
  started: (count) => `Deployed ${count} members together into your team. They run in the background and see each other in their roster; their updates and report notifications arrive at the start of one of your next rounds, and your run stays open while they run.`,
});
