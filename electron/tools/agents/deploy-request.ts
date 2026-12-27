import path from "node:path";
import { resolve_effort } from "../../../shared/models.ts";
import { fork_of, type Fork } from "../../agents/fork.ts";
import { reachable_live } from "../../agents/live.ts";
import { agent_model_id, find_agent_model, find_fast_model, validate_without_tools, type DeployRequest } from "../../agents/runner.ts";
import { active_turn } from "../../turn/active.ts";
import type { ToolContext } from "../types.ts";
import { caller_agent, run_context } from "./common.ts";
import type { DeployArgs } from "./start.ts";

export type Deployer = { model_id: string; effort: string; lead_id: string | null };

const fork_override_text =
  "fork_turns all starts the agent on a copy of this conversation, which needs your model and effort. Leave model and effort out, or set fork_turns to none and write a complete standalone prompt.";

export const scope_entry = (project_root: string, value: string): string => {
  const relative = path.isAbsolute(value) ? path.relative(project_root, value) : value;
  const inside = !relative.startsWith("..") && !path.isAbsolute(relative);
  const shown = (inside || !path.isAbsolute(value) ? relative : value).replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  return shown || ".";
};

export const main_deployer = async (ctx: ToolContext): Promise<Deployer> => {
  const parent = active_turn(ctx.chat_id);
  if (!parent || parent.message_id !== ctx.turn_id) {
    throw new Error("Agents can only be deployed from a running turn of this chat.");
  }
  return { model_id: await agent_model_id(parent.model.id), effort: parent.effort, lead_id: null };
};

export const lead_deployer = async (ctx: ToolContext): Promise<Deployer> => {
  const lead = caller_agent(ctx);
  if (!lead || lead.profile !== "lead" || !reachable_live(lead)) {
    throw new Error("Members can only be deployed from a running run of a lead.");
  }
  return { model_id: await agent_model_id(lead.model), effort: lead.effort, lead_id: lead.agent_id };
};

const deploy_fork = (ctx: ToolContext, args: DeployArgs, inherits: boolean): Fork | null => {
  if (args.fork_turns === "none") {
    return null;
  }
  if (!inherits) {
    throw new Error(fork_override_text);
  }
  return fork_of(ctx.request());
};

export const deploy_request = async (ctx: ToolContext, args: DeployArgs, from: Deployer, prompt = args.prompt): Promise<DeployRequest> => {
  const model_id = args.model ? await agent_model_id(args.model) : from.model_id;
  const model = args.fast ? await find_fast_model(model_id) : await find_agent_model(model_id);
  if (!model) {
    throw new Error(`${model_id} has no Fast processing. fast works only with the OpenAI models that list_models marks with "Fast available".`);
  }
  const effort = resolve_effort(model, args.effort ?? from.effort);
  const without_tools = validate_without_tools(args.profile, args.without_tools, ctx.settings, model, from.lead_id !== null);
  const fork = deploy_fork(ctx, args, model_id === from.model_id && effort === resolve_effort(model, from.effort));
  return {
    ...run_context(ctx, prompt),
    ...(from.lead_id ? { lead_id: from.lead_id } : {}),
    name: args.name,
    description: args.description,
    topic: args.topic,
    scope: args.scope.map((entry) => scope_entry(ctx.project_root, entry)),
    profile: args.profile,
    without_tools,
    model,
    model_id,
    effort,
    ...(args.fast ? { fast: true as const } : {}),
    ...(fork ? { fork } : {}),
  };
};
