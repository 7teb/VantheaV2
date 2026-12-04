import type { ReviewPlan } from "../../../../shared/models.ts";
import type { ReviewRoute } from "../../../../shared/settings.ts";
import { Segmented, type SegmentedOption } from "../../../components/Segmented.tsx";
import { Select } from "../../../components/Select.tsx";
import { Skeleton } from "../../../components/Skeleton.tsx";
import { use_t, type MessageKey } from "../../../i18n/index.ts";
import { chatgpt_store } from "../../../state/chatgpt.ts";
import { claude_store } from "../../../state/claude.ts";
import { settings_store, update_settings } from "../../../state/settings.ts";
import { use_store } from "../../../state/use-store.ts";
import { SettingsGroup, SettingsRow } from "../SettingsLayout.tsx";
import { use_catalog } from "./use-catalog.ts";

const plan_labels: Record<ReviewPlan, MessageKey> = { chatgpt: "billing.mode_plan", claude: "billing.mode_claude_plan" };

const ReviewSkeleton = () => (
  <>
    {[0, 1].map((row) => (
      <div key={row} className="settings-row" aria-hidden="true">
        <Skeleton width={120} height={13} radius={5} />
        <Skeleton width={180} height={32} radius={9} />
      </div>
    ))}
  </>
);

export const ReviewGroup = () => {
  const t = use_t();
  const review = use_store(settings_store, (view) => view?.review ?? null);
  const chatgpt_ready = use_store(chatgpt_store, (account) => account?.status === "signed_in" && account.plan_enabled);
  const claude_ready = use_store(claude_store, (account) => account?.status === "signed_in");
  const catalog = use_catalog();

  if (catalog.status === "failed") {
    return null;
  }
  if (review === null || catalog.status === "loading") {
    return (
      <SettingsGroup label={t("billing.review_title")}>
        <ReviewSkeleton />
      </SettingsGroup>
    );
  }

  const { models, review: list } = catalog.catalog;
  const model_id = list.models.includes(review.model) ? review.model : list.models[0];
  const plan = list.plans[model_id];
  const ready: Record<ReviewPlan, boolean> = { chatgpt: chatgpt_ready, claude: claude_ready };
  const route_options: SegmentedOption<ReviewRoute>[] = [
    { id: "api", label: t("billing.mode_api") },
    ...(plan ? [{ id: "plan" as const, label: t(plan_labels[plan]), disabled: !ready[plan] }] : []),
  ];

  return (
    <SettingsGroup label={t("billing.review_title")}>
      <SettingsRow label={t("billing.review_model")}>
        <Select
          options={list.models.map((id) => ({ id, label: models.find((model) => model.id === id)?.label ?? id }))}
          value={model_id}
          label={t("billing.review_model")}
          on_change={(id) => void update_settings({ review: { model: id } })}
        />
      </SettingsRow>
      <SettingsRow label={t("billing.review_route")}>
        <Segmented
          className="billing-switch"
          options={route_options}
          value={plan ? review.route : "api"}
          label={t("billing.review_route")}
          on_change={(route) => void update_settings({ review: { route } })}
        />
      </SettingsRow>
    </SettingsGroup>
  );
};
