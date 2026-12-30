import type { ApprovalPolicy, SessionOptions } from "../../shared/api/contract.ts";
import { permission_modes, type PermissionMode } from "../../shared/chat.ts";
import { catalog_choice, model_listing, settings_choice, successor_id, type ModelChoice, type ModelEntry } from "../../shared/models.ts";
import type { RunOptions } from "../turn/run-options.ts";
import { optional_choice, optional_text, RequestError } from "./body.ts";
import type { ApiContext } from "./router.ts";
import { approval_policies, session_options } from "./session-store.ts";

export { forget_session_options, remember_session_options } from "./session-store.ts";

export const default_mode: PermissionMode = "auto";

export const default_approvals: ApprovalPolicy = "reject";

export const parse_session_options = async (context: ApiContext, raw: Record<string, unknown>): Promise<SessionOptions> => {
  const model = optional_text(raw, "model", 300);
  const effort = optional_text(raw, "effort", 40);
  const mode = optional_choice(raw, "mode", permission_modes);
  const approvals = optional_choice(raw, "approvals", approval_policies);
  if (model !== undefined && !model_listing((await context.model_catalog()).models, model)) {
    throw new RequestError(400, "unknown_model", `the model ${model} is not in the model catalog`);
  }
  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(mode === undefined ? {} : { mode }),
    ...(approvals === undefined ? {} : { approvals }),
  };
};

const base_choice = (merged: SessionOptions, stored: ModelChoice | undefined, settings: Parameters<typeof settings_choice>[0]): ModelChoice => {
  const current = stored ?? settings_choice(settings);
  const { tier, ...rest } = current;
  const picked = merged.model === undefined ? current : { ...rest, model: merged.model, pro: false };
  if (merged.effort === undefined) {
    return picked;
  }
  const { major, ...without_major } = picked;
  return { ...without_major, effort: merged.effort };
};

const offered_options = (models: readonly ModelEntry[], options: SessionOptions): SessionOptions => {
  const { model, ...rest } = options;
  return model === undefined || model_listing(models, successor_id(models, model) ?? model) ? options : rest;
};

export const resolve_run_options = async (context: ApiContext, chat_id: string, body: SessionOptions): Promise<RunOptions> => {
  const { models } = await context.model_catalog();
  const merged: SessionOptions = { ...offered_options(models, session_options(chat_id)), ...body };
  const base = base_choice(merged, context.session_meta(chat_id)?.choice, context.settings());
  return {
    mode: merged.mode ?? default_mode,
    choice: catalog_choice(models, base),
    approvals: merged.approvals ?? default_approvals,
  };
};
