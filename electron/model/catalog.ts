import { find_model, flex_base, verbosity_levels, type ImageModelEntry, type ModelCatalog, type ModelEntry, type ProVariant, type ReviewModels, type ReviewPlan, type SideModelEntry, speed_tiers, type SpeedRoute, type SpeedTier, type SideModelRole, type Verbosity } from "../../shared/models.ts";
import type { AccountModel } from "../../shared/chatgpt.ts";
import { compact_percent_range, min_context_limit, type ModelContext } from "../../shared/settings.ts";

export const major_effort = "major";

const effort_rank = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

const side_roles: SideModelRole[] = ["title", "vision", "reasoning_status", "transcription", "git_text"];

type Raw = Record<string, unknown>;

const fail = (where: string, problem: string): never => {
  throw new Error(`model catalog: ${where}: ${problem}`);
};

const as_record = (value: unknown, where: string): Raw =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : fail(where, "must be an object");

const as_text = (value: unknown, where: string): string =>
  typeof value === "string" && value.trim() ? value : fail(where, "must be a non-empty string");

const as_count = (value: unknown, where: string): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fail(where, "must be a positive integer");

const as_flag = (value: unknown, where: string): boolean => (typeof value === "boolean" ? value : fail(where, "must be true or false"));

const as_percent = (value: unknown, where: string): number =>
  typeof value === "number" && Number.isInteger(value) && value >= compact_percent_range.min && value <= compact_percent_range.max
    ? value
    : fail(where, `must be an integer from ${compact_percent_range.min} to ${compact_percent_range.max}`);

const as_texts = (value: unknown, where: string): string[] => {
  if (!Array.isArray(value)) {
    return fail(where, "must be an array of strings");
  }
  return value.map((item, index) => as_text(item, `${where}[${index}]`));
};

const parse_efforts = (value: unknown, where: string): string[] => {
  const efforts = as_texts(value, where);
  const ranks = efforts.map((effort) => effort_rank.indexOf(effort));
  if (ranks.some((rank) => rank < 0)) {
    fail(where, `every effort must be one of ${effort_rank.join(", ")}`);
  }
  if (ranks.some((rank, index) => index > 0 && rank <= (ranks[index - 1] ?? -1))) {
    fail(where, "efforts must be unique and ordered from lowest to highest");
  }
  return efforts;
};

const parse_verbosity = (value: unknown, where: string): Verbosity =>
  verbosity_levels.find((level) => level === value) ?? fail(where, `must be one of ${verbosity_levels.join(", ")}`);

const parse_pro = (value: unknown, where: string): ProVariant => {
  const raw = as_record(value, where);
  return { id: as_text(raw.id, `${where}.id`), label: as_text(raw.label, `${where}.label`) };
};

const parse_speed_route = (value: unknown, where: string): SpeedRoute => {
  if (Array.isArray(value)) {
    return { provider_order: as_texts(value, where) };
  }

  if (!value || typeof value !== "object") {
    return fail(where, "must be an array of strings or an object with provider_order");
  }

  const raw = value as Raw;
  return {
    provider_order: as_texts(raw.provider_order, `${where}.provider_order`),
    ...(raw.id === undefined ? {} : { id: as_text(raw.id, `${where}.id`) }),
    ...(raw.max_output === undefined ? {} : { max_output: as_count(raw.max_output, `${where}.max_output`) }),
  };
};

const parse_tiers = (value: unknown, where: string): Partial<Record<SpeedTier, SpeedRoute>> => {
  const tiers: Partial<Record<SpeedTier, SpeedRoute>> = {};
  for (const [key, route] of Object.entries(as_record(value, where))) {
    const tier = speed_tiers.find((entry) => entry === key);
    if (!tier) {
      return fail(`${where}.${key}`, `must be one of ${speed_tiers.join(", ")}`);
    }

    tiers[tier] = parse_speed_route(route, `${where}.${key}`);
  }
  return tiers;
};

const parse_default_context = (value: unknown, where: string, context_length: number): ModelContext => {
  const raw = as_record(value, where);
  const limit = raw.limit === null ? null : as_count(raw.limit, `${where}.limit`);
  if (limit !== null && (limit < min_context_limit || limit >= context_length)) {
    return fail(`${where}.limit`, `must be null or at least ${min_context_limit} and below the model's context_length`);
  }
  return { limit, compact_percent: as_percent(raw.compact_percent, `${where}.compact_percent`) };
};

const parse_model = (value: unknown, index: number): ModelEntry => {
  const where = `models[${index}]`;
  const raw = as_record(value, where);
  const id = as_text(raw.id, `${where}.id`);
  const named = `${where} (${id})`;
  const efforts = parse_efforts(raw.efforts, `${named}.efforts`);
  const default_effort = typeof raw.default_effort === "string" ? raw.default_effort : "";
  const context_length = as_count(raw.context_length, `${named}.context_length`);
  if (efforts.length ? !efforts.includes(default_effort) : default_effort !== "") {
    fail(`${named}.default_effort`, efforts.length ? "must be one of the model's efforts" : "must be empty when the model has no efforts");
  }
  const major = raw.major === undefined ? null : as_text(raw.major, `${named}.major`);
  if (major !== null && !efforts.includes(major)) {
    fail(`${named}.major`, "must be one of the model's efforts");
  }
  return {
    id,
    label: as_text(raw.label, `${named}.label`),
    provider: as_text(raw.provider, `${named}.provider`),
    provider_order: as_texts(raw.provider_order, `${named}.provider_order`),
    efforts: efforts.length ? [...efforts, major_effort] : efforts,
    default_effort,
    ...(major === null ? {} : { major }),
    vision: as_flag(raw.vision, `${named}.vision`),
    context_length,
    max_output: as_count(raw.max_output, `${named}.max_output`),
    reasoning_passback: raw.reasoning_passback === undefined ? false : as_flag(raw.reasoning_passback, `${named}.reasoning_passback`),
    ...(raw.reasoning_required === undefined ? {} : { reasoning_required: as_flag(raw.reasoning_required, `${named}.reasoning_required`) }),
    ...(raw.verbosity === undefined ? {} : { verbosity: parse_verbosity(raw.verbosity, `${named}.verbosity`) }),
    ...(raw.note === undefined ? {} : { note: as_text(raw.note, `${named}.note`) }),
    ...(raw.pro === undefined ? {} : { pro: parse_pro(raw.pro, `${named}.pro`) }),
    ...(raw.tiers === undefined ? {} : { tiers: parse_tiers(raw.tiers, `${named}.tiers`) }),
    ...(raw.default_context === undefined ? {} : { default_context: parse_default_context(raw.default_context, `${named}.default_context`, context_length) }),
    ...(raw.claude_code === undefined ? {} : { claude_code: as_text(raw.claude_code, `${named}.claude_code`) }),
  };
};

const resolve_fallbacks = (raw_models: unknown[], models: ModelEntry[]): ModelEntry[] =>
  models.map((model, index) => {
    const target_id = as_record(raw_models[index], `models[${index}]`).fallback;
    if (target_id === undefined) {
      return model;
    }
    const where = `models[${index}] (${model.id}).fallback`;
    const target = models.find((entry) => entry.id === as_text(target_id, where));
    if (!target || target.id === model.id) {
      return fail(where, "must name another model id from this catalog");
    }
    if (as_record(raw_models[models.indexOf(target)], where).fallback !== undefined) {
      return fail(where, `must name a model without its own fallback, ${target.id} has one`);
    }
    if (model.vision && !target.vision) {
      return fail(where, `must name a model that takes images, because ${model.id} has vision true and ${target.id} has vision false`);
    }
    return { ...model, fallback: { id: target.id, label: target.label, provider_order: target.provider_order } };
  });

const parse_image_model = (value: unknown, index: number): ImageModelEntry => {
  const where = `image_models[${index}]`;
  const raw = as_record(value, where);
  const id = as_text(raw.id, `${where}.id`);
  return { id, label: as_text(raw.label, `${where} (${id}).label`), quality: as_flag(raw.quality, `${where} (${id}).quality`) };
};

const parse_side = (value: unknown): Record<SideModelRole, string> => {
  const raw = as_record(value, "side");
  const entries = side_roles.map((role) => [role, as_text(raw[role], `side.${role}`)] as const);
  return Object.fromEntries(entries) as Record<SideModelRole, string>;
};

const review_model = (id: string, models: ModelEntry[]): ModelEntry => models.find((model) => model.id === id) ?? fail("review.models", `${id} has no entry in models`);

const review_plans = (entries: ModelEntry[]): Record<string, ReviewPlan> => {
  const plans: Record<string, ReviewPlan> = {};
  for (const entry of entries) {
    if (plan_eligible(entry)) {
      plans[entry.id] = "chatgpt";
    } else if (entry.claude_code !== undefined) {
      plans[entry.id] = "claude";
    }
  }
  return plans;
};

const parse_review = (value: unknown, models: ModelEntry[]): ReviewModels => {
  const raw = as_record(value, "review");
  const effort = as_text(raw.effort, "review.effort");
  if (!effort_rank.includes(effort)) {
    fail("review.effort", `must be one of ${effort_rank.join(", ")}`);
  }
  const listed = Array.isArray(raw.models) && raw.models.length ? raw.models : fail("review.models", "must be a non-empty array");
  const entries = listed.map((id, index) => review_model(as_text(id, `review.models[${index}]`), models));
  const ids = entries.map((entry) => entry.id);
  unique_ids(ids, "review.models");
  return { models: ids, effort, plans: review_plans(entries) };
};

const parse_side_model = (value: unknown, index: number): SideModelEntry => {
  const where = `side_models[${index}]`;
  const raw = as_record(value, where);
  const id = as_text(raw.id, `${where}.id`);
  return { id, context_length: as_count(raw.context_length, `${where} (${id}).context_length`), max_output: as_count(raw.max_output, `${where} (${id}).max_output`) };
};

const unique_ids = (ids: string[], where: string) => {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      fail(where, `duplicate id ${id}`);
    }
    seen.add(id);
  }
};

export const parse_catalog = (value: unknown): ModelCatalog => {
  const raw = as_record(value, "root");
  if (!Array.isArray(raw.models) || !raw.models.length) {
    return fail("models", "must be a non-empty array");
  }
  if (!Array.isArray(raw.image_models)) {
    return fail("image_models", "must be an array");
  }
  const models = resolve_fallbacks(raw.models, raw.models.map(parse_model));
  const image_models = raw.image_models.map(parse_image_model);
  const side_list = raw.side_models === undefined ? [] : Array.isArray(raw.side_models) ? raw.side_models : fail("side_models", "must be an array");
  const side_models = side_list.map(parse_side_model);
  unique_ids(
    models.flatMap((model) => (model.pro ? [model.id, model.pro.id] : [model.id])),
    "models",
  );
  unique_ids(
    image_models.map((model) => model.id),
    "image_models",
  );
  unique_ids(
    side_models.map((model) => model.id),
    "side_models",
  );
  return { models, side: parse_side(raw.side), review: parse_review(raw.review, models), side_models, image_models };
};

export const side_window = (catalog: ModelCatalog, role: SideModelRole): SideModelEntry => {
  const id = catalog.side[role];
  const known = find_model(catalog, id) ?? catalog.side_models.find((model) => model.id === id);
  if (!known) {
    throw new Error(`model catalog: side.${role} names ${id}, which has no entry in models or side_models, so its context window is unknown`);
  }
  return { id, context_length: known.context_length, max_output: known.max_output };
};

export const resolve_effort = (model: ModelEntry, effort: string): string => (model.efforts.includes(effort) ? effort : model.default_effort);

export const api_effort = (model: ModelEntry, effort: string): string => {
  const chosen = resolve_effort(model, effort);
  if (chosen !== major_effort) {
    return chosen;
  }
  return model.major ?? model.efforts.filter((item) => item !== major_effort).at(-1) ?? model.default_effort;
};

export const routes_to_openai = (model: Pick<ModelEntry, "provider_order">): boolean =>
  model.provider_order.some((route) => route === "openai" || route.startsWith("openai/"));

const openai_prefix = "openai/";

export const plan_slug = (model_id: string): string | null => {
  const id = flex_base(model_id) ?? model_id;
  return id.startsWith(openai_prefix) && id.length > openai_prefix.length ? id.slice(openai_prefix.length) : null;
};

export const plan_eligible = (model: Pick<ModelEntry, "id" | "provider_order">): boolean => plan_slug(model.id) !== null && routes_to_openai(model);

export const plan_served = (model: Pick<ModelEntry, "id" | "provider_order">, account: readonly AccountModel[] | null): boolean =>
  plan_eligible(model) && (account === null || account.some((listed) => listed.slug === plan_slug(model.id)));

export type PlanSideRole = Exclude<SideModelRole, "transcription" | "reasoning_status">;

export type PlanSideEntry = { model: string; effort: string };

export type PlanSide = Record<PlanSideRole, PlanSideEntry>;

const plan_side_roles: PlanSideRole[] = ["title", "vision", "git_text"];

const parse_plan_side_entry = (value: unknown, role: PlanSideRole, catalog: ModelCatalog): PlanSideEntry => {
  const where = `plan_side.${role}`;
  const raw = as_record(value, where);
  const model = as_text(raw.model, `${where}.model`);
  const effort = as_text(raw.effort, `${where}.effort`);
  if (!effort_rank.includes(effort)) {
    fail(`${where}.effort`, `must be one of ${effort_rank.join(", ")}`);
  }
  const entry = catalog.models.find((candidate) => candidate.id === model);
  if (!entry) {
    return fail(`${where}.model`, `${model} has no entry in models`);
  }
  if (!plan_eligible(entry)) {
    fail(`${where}.model`, `${model} does not route to OpenAI, so the ChatGPT plan cannot serve it`);
  }
  if (role === "vision" && !entry.vision) {
    fail(`${where}.model`, `${model} has vision false`);
  }
  return { model, effort };
};

export const parse_plan_side = (value: unknown, catalog: ModelCatalog): PlanSide => {
  const raw = as_record(as_record(value, "root").plan_side, "plan_side");
  const entries = plan_side_roles.map((role) => [role, parse_plan_side_entry(raw[role], role, catalog)] as const);
  return Object.fromEntries(entries) as PlanSide;
};

export const reasoning_fields = (model: ModelEntry, effort: string): Record<string, string> => ({
  effort: api_effort(model, effort),
  ...(routes_to_openai(model) ? { summary: "detailed" } : {}),
});

export const round_reasoning_fields = (model: ModelEntry, effort: string): Record<string, string> => ({
  ...reasoning_fields(model, effort),
  ...(model.reasoning_passback && routes_to_openai(model) ? { context: "all_turns" } : {}),
});
