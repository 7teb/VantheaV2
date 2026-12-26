import { ClipboardListIcon, CloseIcon } from "../../components/icons.tsx";
import { Tooltip } from "../../components/Tooltip.tsx";
import { use_t } from "../../i18n/index.ts";
import { toggle_plan } from "../../state/composer.ts";
import { shortcut_hint } from "../shell/shortcuts.ts";

export const PlanChip = ({ draft_key }: { draft_key: string }) => {
  const t = use_t();
  return (
    <Tooltip label={t("commands.plan")} hint={shortcut_hint("toggle_plan", t)}>
      <button
        type="button"
        className="composer-chip draft-chip"
        data-active
        data-kind="plan"
        aria-pressed
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => toggle_plan(draft_key)}
      >
        <span className="draft-chip-icon">
          <ClipboardListIcon />
          <CloseIcon />
        </span>
        <span className="composer-chip-label">{t("composer.plan")}</span>
      </button>
    </Tooltip>
  );
};
