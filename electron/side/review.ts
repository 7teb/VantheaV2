import { existsSync } from "node:fs";
import os from "node:os";
import { plan_lists } from "../billing/catalog.ts";
import { review_target, type ReviewTarget } from "../billing/review.ts";
import { claude_complete } from "../claude/complete.ts";
import { complete } from "../model/complete.ts";
import { prompt_room } from "../context/window.ts";
import { model_catalog } from "../model/catalog-file.ts";
import { complete_plan } from "../model/plan/complete.ts";
import { review_completion, review_limits } from "../model/review-call.ts";
import { context_model } from "../settings/model-context.ts";
import { get_settings } from "../settings/store.ts";
import type { ReviewCall, ReviewModelCall, ReviewReply } from "../tools/types.ts";
import { claude_effort_level } from "../turn/claude/options.ts";

const current_target = async (): Promise<ReviewTarget> => review_target(await model_catalog(), get_settings().review);

const overseer_room = async (): Promise<number> => {
  const target = await current_target();
  if (target.via !== "chatgpt") {
    return target.model.context_length - target.model.max_output;
  }
  const listed = (await plan_lists()).models.find((model) => model.id === target.model.id) ?? target.model;
  return prompt_room(context_model(listed).context_length, listed);
};

const claude_review = async (target: ReviewTarget, call: ReviewCall, signal: AbortSignal): Promise<ReviewReply> => {
  const started = Date.now();
  const result = await claude_complete(
    {
      model: target.model.claude_code ?? target.model.id,
      cwd: call.cwd && existsSync(call.cwd) ? call.cwd : os.tmpdir(),
      system: call.system,
      prompt: call.parts.map((part) => part.text).join("\n\n"),
      schema: call.schema.schema,
      effort: claude_effort_level(target.effort, target.model),
    },
    AbortSignal.any([signal, AbortSignal.timeout(review_limits.deadline_ms)]),
  );
  return {
    text: result.text,
    finish_reason: "stop",
    usage: {
      prompt_tokens: result.usage.input_tokens + result.usage.cache_read_tokens + result.usage.cache_write_tokens,
      estimated_tokens: 0,
      cached_tokens: result.usage.cache_read_tokens,
      cache_write_tokens: result.usage.cache_write_tokens,
      completion_tokens: result.usage.output_tokens,
      reasoning_tokens: result.usage.reasoning_tokens ?? 0,
      cost: null,
      ms: Date.now() - started,
    },
  };
};

const overseer_call = async (call: ReviewCall, signal: AbortSignal): Promise<ReviewReply> => {
  const target = await current_target();
  if (target.via === "claude") {
    return claude_review(target, call, signal);
  }
  return review_completion(target.model.id, call, signal, review_limits, target.effort, target.via === "chatgpt" ? complete_plan : complete);
};

export const review_call: ReviewModelCall = Object.assign(overseer_call, { prompt_room: overseer_room });
