import type { SideModelEntry, SideModelRole } from "../../shared/models.ts";
import { side_window, type PlanSideRole } from "../model/catalog.ts";
import { model_catalog, plan_side_config } from "../model/catalog-file.ts";
import { context_model } from "../settings/model-context.ts";
import { get_settings } from "../settings/store.ts";
import { plan_lists, type PlanLists } from "./catalog.ts";
import { pick_plan_side, type SidePick } from "./offered.ts";

type SideChoice = { model_id: string; effort: string | null };

const plan_pick = async (role: PlanSideRole, lists: PlanLists): Promise<SidePick> => pick_plan_side(role, await plan_side_config(), lists.side_pool, lists.account);

export const side_choice = async (role: SideModelRole): Promise<SideChoice> => {
  if (role === "transcription" || role === "reasoning_status" || get_settings().billing !== "chatgpt") {
    return { model_id: (await model_catalog()).side[role], effort: null };
  }
  return plan_pick(role, await plan_lists());
};

export const side_room = async (role: "git_text"): Promise<SideModelEntry> => {
  if (get_settings().billing !== "chatgpt") {
    return side_window(await model_catalog(), role);
  }
  const lists = await plan_lists();
  const { model_id } = await plan_pick(role, lists);
  const entry = lists.models.find((model) => model.id === model_id);
  if (!entry) {
    throw new Error(`model catalog: the git_text side model ${model_id} has no entry in models, so its context window is unknown`);
  }
  const sized = context_model(entry);
  return { id: sized.id, context_length: sized.context_length, max_output: sized.max_output };
};
