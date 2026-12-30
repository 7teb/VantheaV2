import type { HumanDecision } from "../../shared/approval.ts";
import type { ModelEntry } from "../../shared/models.ts";
import type { ReviewActor, ReviewRecord, ReviewStep } from "../../shared/review.ts";
import { guarded_roots } from "../app/runtime.ts";
import { bash_env } from "../shell/git-bash.ts";
import { human_requests_of, last_human_id } from "./context.ts";
import { agent_edits, instruction_snapshot } from "./instruction-files.ts";
import type { ProgramFact } from "./launch-targets.ts";
import { read_profile } from "./project-profile.ts";
import type { ActionCall } from "./review-action.ts";
import type { ReviewInput } from "./review-request.ts";
import { chat_fold_key, stored_profile } from "./review-state.ts";
import type { PinChange } from "./source-read.ts";
import type { ScriptFile } from "./sources.ts";
import type { Dialect } from "./statements.ts";
import { command_targets, program_lines, run_git, target_facts, type GitRunner } from "./target-facts.ts";

export type InputRequest = {
  chat_id: string;
  chat_started_at: number;
  project_root: string;
  custom_instructions: string;
  actor: ReviewActor;
  lead?: { id: string; name: string } | null;
  model: ModelEntry;
  profile: string | null;
  delegated_task: string | null;
  records: ReviewRecord[];
  decisions: HumanDecision[];
  steps: ReviewStep[];
  earlier_commands: number;
  call_id: string;
  action: {
    tool: string;
    cwd: string;
    background: boolean;
    subject: string;
    call: ActionCall;
    files: ScriptFile[];
    gaps: string[];
    changed: PinChange[];
    programs: ProgramFact[];
    notes: string[];
    shell: Dialect;
  };
};

export const review_input = async (request: InputRequest, git: GitRunner = run_git): Promise<ReviewInput> => {
  const humans = human_requests_of(request.chat_id);
  const chat_key = chat_fold_key(humans, request.custom_instructions);
  const profile = stored_profile(request.chat_id, request.project_root, chat_key) ?? (await read_profile(request.project_root));
  const snapshot = await instruction_snapshot(request.chat_id, request.project_root, humans, git);
  const edits = await agent_edits(request.chat_id, request.project_root);
  const { action } = request;
  const targets = action.call.kind !== "command" ? null : await command_targets(action.subject, action.cwd, action.files, action.shell === "posix" ? bash_env(process.env) : process.env, action.shell);
  const facts = targets ? [...program_lines(action.programs, action.notes, action.files), ...(await target_facts(targets, { chat_id: request.chat_id, chat_started_at: request.chat_started_at }, git))] : [];
  return {
    chat: { chat_id: request.chat_id, project_root: request.project_root, custom_instructions: request.custom_instructions, humans, profile, snapshot, app_data: guarded_roots() },
    chat_key,
    agent: {
      actor: request.actor,
      model: { id: request.model.id, label: request.model.label },
      profile: request.profile,
      delegated_task: request.delegated_task,
      earlier_commands: request.earlier_commands,
      ...(request.lead ? { lead: request.lead } : {}),
    },
    source: { records: request.records, decisions: request.decisions, steps: request.steps },
    mark: last_human_id(request.chat_id),
    call_id: request.call_id,
    action: { ...request.action, edits: { text: edits.text, since: snapshot.number }, facts },
  };
};
