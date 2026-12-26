import { agent_detail } from "../../agents/detail.ts";
import { reachable_live, unreachable_state } from "../../agents/live.ts";
import { current_run, type AgentRecord, type RunRecord } from "../../agents/records.ts";
import { cancel_agent, message_agent } from "../../agents/runner.ts";
import { running_members } from "../../agents/team.ts";
import { read_boolean } from "../browser/common.ts";
import { failed, guarded, read_int_arg } from "../fs/common.ts";
import { define_tool } from "../types.ts";
import { agent_id_property, agent_view, caller_agent, owned_agent, read_agent_id, read_text, readable_agent } from "./common.ts";

const id_parameters = {
  type: "object" as const,
  properties: { agent_id: agent_id_property },
  required: ["agent_id"],
  additionalProperties: false,
};

const latest = (agent: AgentRecord): RunRecord => {
  const run = current_run(agent);
  if (!run) {
    throw new Error(`Agent ${agent.agent_id} has no runs.`);
  }
  return run;
};

export const get_agent_status_tool = define_tool<{ agent_id: string; report_from: number }>({
  spec: {
    name: "get_agent_status",
    description:
      "Detail of one agent's latest run: status and runtime, topic and scope, the task, files read and written, every peer message it sent and received with the full text, open questions, recent activity while it runs, and its report once it finished. The main agent gets the path of the complete report file; a sub-agent gets the report text itself, in pages: when the report continues, the result names the report_from value for the rest. It never waits; completion notifications arrive automatically, so do not poll it. For a lead it also lists the team with each member's status. You can read the agents list_agents shows you.",
    parameters: {
      type: "object",
      properties: {
        agent_id: agent_id_property,
        report_from: { type: "integer", description: "Sub-agents only: the character offset of the report to continue from, as named at the end of the previous page. Default 0." },
      },
      required: ["agent_id"],
      additionalProperties: false,
    },
  },
  profiles: ["main", "explore", "worker"],
  concurrent: true,
  parse: (raw) => ({ agent_id: read_agent_id(raw), report_from: read_int_arg(raw, "report_from", 0, Number.MAX_SAFE_INTEGER) ?? 0 }),
  run: (ctx, args) =>
    guarded(ctx, "get_agent_status", async () => {
      const agent = readable_agent(ctx, args.agent_id);
      const run = latest(agent);
      return { status: "done", text: await agent_detail(agent, run, ctx.profile, args.report_from), view: agent_view(agent, run) };
    }),
});

export const cancel_agent_tool = define_tool<{ agent_id: string }>({
  spec: {
    name: "cancel_agent",
    description:
      "Stop an agent's running run. Its transcript stays readable but no report comes back, and continue_agent can start it again later. Use it for an agent that is stuck or drifted, or whose work is no longer needed. Cancelling a lead also stops every running member of its team.",
    parameters: id_parameters,
  },
  profiles: ["main", "lead"],
  parse: (raw) => ({ agent_id: read_agent_id(raw) }),
  run: (ctx, args) =>
    guarded(ctx, "cancel_agent", async () => {
      const agent = owned_agent(ctx, args.agent_id, "cancel_agent");
      const run = latest(agent);
      const members = agent.profile === "lead" ? running_members(agent).length : 0;
      if (!cancel_agent(agent, caller_agent(ctx) ? "parent" : "outside")) {
        return { status: "done", text: `Agent ${agent.agent_id} is not running (${run.status}); nothing was stopped.`, view: agent_view(agent, run) };
      }
      const text =
        agent.profile === "lead"
          ? `Cancelled lead ${agent.agent_id} ("${agent.name}") and ${members} running member(s) of its team. No report will arrive from these runs.`
          : `Cancelled agent ${agent.agent_id} ("${agent.name}"). No report will arrive from this run.`;
      return { status: "done", text, view: agent_view(agent, run) };
    }),
});

const not_running = (agent: AgentRecord) =>
  failed(`Agent ${agent.agent_id} ${unreachable_state(agent)}, so it cannot receive a message. Use continue_agent to start a new run on its kept context once it has ended.`, {
    kind: "agent_not_running",
    name: agent.name,
  });

export const message_agent_tool = define_tool<{ agent_id: string; text: string; interrupt: boolean }>({
  spec: {
    name: "message_agent",
    description:
      "Send an instruction to a running agent. By default it arrives at the start of the agent's next round, after the step it is on. With interrupt true it arrives now: the app stops the agent's unfinished response and its running tool calls, and the agent goes on from there with your message, its context and a list of which calls completed, were stopped or never started. Use it to narrow the scope, hand over a missing fact, tell it to wrap up and report now, or step in when agents are stuck messaging each other. You message the agents you deployed yourself: the main agent its own sub-agents and leads, a lead the members of its team.",
    parameters: {
      type: "object",
      properties: {
        agent_id: agent_id_property,
        text: { type: "string", description: "Concrete, self-contained instruction; the agent does not know what you are doing." },
        interrupt: {
          type: "boolean",
          description:
            "Default false. True stops what the agent is doing right now. The reasoning of its unfinished response is lost and a stopped command can be left half done, so set it only when the work it is doing is wrong or no longer needed. Leave it out for extra facts, questions and anything that can wait for the end of its step. Interrupting a lead does not stop its team.",
        },
      },
      required: ["agent_id", "text"],
      additionalProperties: false,
    },
  },
  profiles: ["main", "lead"],
  parse: (raw) => ({ agent_id: read_agent_id(raw), text: read_text(raw, "text"), interrupt: read_boolean(raw, "interrupt", false) }),
  run: (ctx, args) =>
    guarded(ctx, "message_agent", async () => {
      const agent = owned_agent(ctx, args.agent_id, "message_agent");
      const run = latest(agent);
      if (!reachable_live(agent)) {
        return not_running(agent);
      }
      if (!message_agent(agent, args.text, args.interrupt)) {
        return not_running(agent);
      }
      const arrival = args.interrupt ? "with an interrupt: its current step is being stopped and it reads the message next" : "; it arrives at the start of the agent's next round";
      return { status: "done", text: `Queued for agent ${agent.agent_id}${args.interrupt ? " " : ""}${arrival}.`, view: agent_view(agent, run) };
    }),
});
