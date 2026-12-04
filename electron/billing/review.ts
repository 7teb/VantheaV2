import { find_model, type ModelCatalog, type ModelEntry, type ReviewPlan } from "../../shared/models.ts";
import type { ReviewSetting } from "../../shared/settings.ts";

export type ReviewTarget = { model: ModelEntry; effort: string; via: "api" | ReviewPlan };

export const review_target = (catalog: ModelCatalog, setting: ReviewSetting): ReviewTarget => {
  const id = catalog.review.models.includes(setting.model) ? setting.model : catalog.review.models[0];
  const model = find_model(catalog, id);
  if (!model) {
    throw new Error(`model catalog: the review model ${id} has no entry in models`);
  }
  const plan = setting.route === "plan" ? catalog.review.plans[id] : undefined;
  return { model, effort: catalog.review.effort, via: plan ?? "api" };
};
