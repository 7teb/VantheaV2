import type { AgentSummary, BackgroundTask } from "../../../../shared/ipc/work.ts";
import type { WorkflowSummary } from "../../../../shared/workflow.ts";
import { team_of } from "../agents/team-meta.ts";

export type TaskEntry =
  | { kind: "team"; lead: AgentSummary | null; members: AgentSummary[] }
  | { kind: "shell"; task: BackgroundTask }
  | { kind: "workflow"; summary: WorkflowSummary };

type TaskGroups = { running: TaskEntry[]; finished: TaskEntry[] };

type Placed = { entry: TaskEntry; running: boolean; started: number };

const agent_running = (agent: AgentSummary) => agent.runs.some((run) => run.status === "running");

const agent_started = (agent: AgentSummary) => agent.runs.reduce((latest, run) => Math.max(latest, Date.parse(run.started_at)), 0);

const outside_workflows = (agents: AgentSummary[], workflows: WorkflowSummary[]): AgentSummary[] => {
  const listed = new Set(workflows.map((summary) => summary.run_id));
  return agents.filter((agent) => !agent.workflow || !listed.has(agent.workflow.run_id));
};

export const main_members = (agents: AgentSummary[], workflows: WorkflowSummary[] = []): AgentSummary[] => {
  const leads = new Set(agents.filter((agent) => agent.profile === "lead").map((agent) => agent.agent_id));
  return outside_workflows(agents, workflows).filter((agent) => agent.profile !== "lead" && !(agent.lead_id && leads.has(agent.lead_id)));
};

const place_team = (lead: AgentSummary | null, members: AgentSummary[]): Placed => ({
  entry: { kind: "team", lead, members },
  running: [...(lead ? [lead] : []), ...members].some(agent_running),
  started: lead ? agent_started(lead) : Math.max(0, ...members.map(agent_started)),
});

const place_task = (task: BackgroundTask): Placed => ({
  entry: { kind: "shell", task },
  running: task.status === "running",
  started: Date.parse(task.started_at),
});

const place_workflow = (summary: WorkflowSummary): Placed => ({
  entry: { kind: "workflow", summary },
  running: summary.status === "running",
  started: Date.parse(summary.started_at),
});

export const group_tasks = (agents: AgentSummary[], tasks: BackgroundTask[], workflows: WorkflowSummary[] = []): TaskGroups => {
  const leads = outside_workflows(agents, workflows).filter((agent) => agent.profile === "lead");
  const direct = main_members(agents, workflows);
  const teams = [...leads.map((lead) => place_team(lead, team_of(agents, lead.agent_id))), ...(direct.length > 0 ? [place_team(null, direct)] : [])];
  const placed = [...teams, ...tasks.map(place_task), ...workflows.map(place_workflow)].sort((left, right) => right.started - left.started);
  return {
    running: placed.filter((item) => item.running).map((item) => item.entry),
    finished: placed.filter((item) => !item.running).map((item) => item.entry),
  };
};
