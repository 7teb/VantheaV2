import type { AgentProfile } from "../../../shared/ipc/work.ts";
import { label_of, profile_text } from "../../agents/roster.ts";
import { deploy_agent, ensure_capacity } from "../../agents/runner.ts";
import { guarded } from "../fs/common.ts";
import { define_tool, ToolArgumentError } from "../types.ts";
import { agent_view } from "./common.ts";
import { deploy_request, lead_deployer } from "./deploy-request.ts";
import { deploy_properties, deploy_required, parse_deploy, running_peers, type DeployArgs } from "./start.ts";

export const read_member_profile = (raw: Record<string, unknown>): AgentProfile => {
  if (raw.profile !== "explore" && raw.profile !== "worker") {
    throw new ToolArgumentError("profile must be explore or worker; a lead cannot deploy another lead");
  }
  return raw.profile;
};

const member_properties = {
  ...deploy_properties,
  topic: { type: "string", description: "One word or short phrase for the area of work. Members with the same topic coordinate directly; reuse the topic of running members for related work." },
  scope: { type: "array", items: { type: "string" }, description: "Optional project paths (files or folders) this member owns or works in. Members whose scopes or written files overlap are introduced to each other." },
  prompt: {
    type: "string",
    description:
      "The task for this member: the goal, what other members own, constraints, and what the report must contain. With fork_turns all the member has your conversation up to this call, so do not repeat what is in it. With fork_turns none it knows nothing else about this chat or your task: write a complete standalone task with the relevant paths and facts.",
  },
  profile: {
    type: "string",
    enum: ["explore", "worker"],
    description: "explore is read-only and its file tools stay inside the project. worker can also edit files and run commands under the same permission checks as you. A lead cannot deploy another lead.",
  },
};

export const deploy_member_tool = define_tool<DeployArgs>({
  spec: {
    name: "deploy_agent",
    description:
      "Start one member of your team in the background and return at once. To start two or more members, use deploy_agents: it starts them together. The member has its own context, which starts as a copy of your conversation unless fork_turns is none. It works under this chat's permission mode, cannot talk to the user or the main agent and cannot deploy agents. While it runs it sends you short updates with confirmed results through message_lead, which arrive at the start of your next round; do not redo work an update says it covers. Its report notification arrives the same way when it finishes, and your run stays open until every member has ended. Every running member counts toward the limit of running agents in this chat; when the limit is reached this call fails, and you wait for a member to finish or do the task yourself.",
    parameters: { type: "object", properties: member_properties, required: deploy_required, additionalProperties: false },
  },
  profiles: ["lead"],
  concurrent: true,
  parse: (raw) => parse_deploy(raw, read_member_profile),
  run: (ctx, args) =>
    guarded(ctx, "deploy_agent", async () => {
      const from = await lead_deployer(ctx);
      ensure_capacity(ctx.chat_id);
      const request = await deploy_request(ctx, args, from);
      const started = deploy_agent(request);
      const { agent } = started;
      return {
        status: "done",
        text: `Deployed member ${label_of(agent)} (id ${agent.agent_id}, ${profile_text(agent)}, model ${agent.model}${request.effort ? `, effort ${request.effort}` : ""}, topic ${args.topic}) into your team. It runs in the background; its updates and its report notification arrive at the start of one of your next rounds, and your run stays open while it runs. ${running_peers(agent)}`,
        view: agent_view(agent, started.run),
      };
    }),
});
