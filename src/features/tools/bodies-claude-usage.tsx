import type { ClaudeLimit } from "../../../shared/claude.ts";
import { use_language, use_t } from "../../i18n/index.ts";
import { clock_label } from "../scheduled/scheduled-time.ts";
import type { BodyProps } from "./body-types.ts";
import "./bodies-models.css";

export const ClaudeUsageBody = ({ view }: BodyProps<"claude_usage">) => {
  const t = use_t();
  const language = use_language();
  const limit_name = ({ window, model }: ClaudeLimit) => {
    if (window === "five_hours") {
      return t("tools.usage_five_hours");
    }
    return model === null ? t("tools.usage_week") : t("tools.usage_week_model", { model });
  };
  return (
    <div className="tool-body-stack">
      <div className="model-prices inset-surface">
        <span className="model-prices-head">{t("tools.model_claude_plan")}</span>
        <span className="model-prices-head model-prices-amount">{t("tools.usage_used")}</span>
        <span className="model-prices-head model-prices-amount">{t("tools.usage_resets")}</span>
        {view.limits.map((limit) => (
          <div key={`${limit.window}:${limit.model ?? ""}`} className="model-prices-row">
            <span className="model-prices-model">
              <span className="model-prices-name">{limit_name(limit)}</span>
            </span>
            <span className="model-prices-amount">{limit.used}%</span>
            <span className="model-prices-amount">{limit.resets_at === null ? null : clock_label(limit.resets_at, Date.now(), language)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
