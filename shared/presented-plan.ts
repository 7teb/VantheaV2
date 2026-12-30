import type { Message, ToolStep } from "./chat.ts";

export type PresentedPlan = { call_id: string; text: string };

const plan_of = (step: ToolStep): PresentedPlan[] => (step.view?.kind === "plan" ? [{ call_id: step.call_id, text: step.view.text }] : []);

export const presented_plan = (message: Message | undefined, call_id: string | null): PresentedPlan | null => {
  if (message?.role !== "assistant") {
    return null;
  }
  const plans = message.steps.flatMap((step) => (step.kind === "tool" ? plan_of(step) : []));
  return plans.findLast((plan) => call_id === null || plan.call_id === call_id) ?? null;
};
