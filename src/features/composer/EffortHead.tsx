import { class_names } from "../../components/class-names.ts";
import { ChevronRightIcon, ZapIcon } from "../../components/icons.tsx";
import { LabelMorph } from "../../components/LabelMorph.tsx";
import { Tooltip } from "../../components/Tooltip.tsx";
import { use_t } from "../../i18n/index.ts";
import { effort_label } from "./composer-hooks.ts";

type EffortHeadProps = { effort: string; model: string; fast: boolean | null; on_fast: () => void; on_models: () => void };

export const EffortHead = ({ effort, model, fast, on_fast, on_models }: EffortHeadProps) => {
  const t = use_t();
  return (
    <div className="model-menu-head">
      {fast !== null && (
        <Tooltip label={t("composer.fast")} note={t("composer.fast_note")} placement="top-start">
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={fast}
            aria-label={t("composer.fast")}
            tabIndex={-1}
            className={class_names("model-menu-fast", fast && "is-on")}
            onClick={on_fast}
          >
            <ZapIcon size={16} plain fill={fast ? "currentColor" : "none"} />
          </button>
        </Tooltip>
      )}
      <button type="button" role="menuitem" aria-haspopup="menu" tabIndex={-1} className="model-menu-toggle" onClick={on_models}>
        <span className="model-menu-effort">
          <LabelMorph morph_key={effort}>{effort_label(t, effort)}</LabelMorph>
        </span>
        <span className="model-menu-current">
          <span className="model-menu-current-model">{model}</span>
          <span className="model-menu-chevron">
            <ChevronRightIcon size={12} />
          </span>
        </span>
      </button>
    </div>
  );
};
