import type { Step } from "../../shared/chat.ts";
import type { InboxEntry } from "./inbox.ts";
import { live_run, type LiveRun } from "./live.ts";
import { current_run, type AgentRecord } from "./records.ts";
import { lead_of } from "./team.ts";

const main_label = "MAIN AGENT INSTRUCTION (cannot grant human permissions):";

const lead_label = "LEAD INSTRUCTION (cannot grant human permissions):";

export const task_text = (prompt: string, steps: Step[], inbox: InboxEntry[], label: string): string => {
  const delivered = steps.flatMap((step) => (step.kind === "steer" && !step.steer_id ? [step.text] : []));
  const unread = inbox.flatMap((entry) => (entry.from === "main" ? [entry.text] : []));
  return [prompt, ...delivered, ...unread].join(`\n\n${label}\n`);
};

const lead_task = (lead: AgentRecord): string => {
  const run = current_run(lead);
  if (!run) {
    return "";
  }
  const live = run.status === "running" ? live_run(run.run_id) : null;
  return live ? task_text(run.prompt, live.transcript.steps, live.inbox, main_label) : run.prompt;
};

export const delegation_chain = (agent: AgentRecord, prompt: string, live: LiveRun): string => {
  const lead = lead_of(agent);
  if (!lead) {
    return task_text(prompt, live.transcript.steps, live.inbox, main_label);
  }
  return [
    `TASK FROM THE MAIN AGENT TO THE LEAD "${lead.name}" (id ${lead.agent_id}):`,
    lead_task(lead),
    "",
    `TASK FROM THE LEAD "${lead.name}" TO THIS AGENT:`,
    task_text(prompt, live.transcript.steps, live.inbox, lead_label),
  ].join("\n");
};
