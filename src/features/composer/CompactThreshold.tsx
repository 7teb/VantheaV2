import { useState } from "react";
import type { ModelEntry } from "../../../shared/models.ts";
import type { ModelContext } from "../../../shared/settings.ts";
import { ChevronDownIcon } from "../../components/icons.tsx";
import { Menu } from "../../components/Menu.tsx";
import { use_t } from "../../i18n/index.ts";
import { set_auto_compact } from "../../state/settings.ts";
import { auto_compact_options } from "./context-options.ts";

export const CompactThreshold = ({ model, setting }: { model: ModelEntry; setting: ModelContext | undefined }) => {
  const t = use_t();
  const [anchor, set_anchor] = useState<HTMLButtonElement | null>(null);
  const [open, set_open] = useState(false);
  const options = auto_compact_options(t, model, setting);
  const chosen = options.find((option) => option.selected);
  return (
    <>
      <button ref={set_anchor} type="button" className="context-threshold" aria-haspopup="menu" aria-expanded={open} onClick={() => set_open(!open)}>
        {t("context.compact_at")} <b>{chosen?.label}</b>
        <ChevronDownIcon />
      </button>
      <Menu
        open={open}
        anchor={anchor}
        label={t("context.auto_compact")}
        placement="top-start"
        min_width={188}
        on_close={() => set_open(false)}
        sections={[
          {
            id: "threshold",
            items: options.map((option) => ({ id: option.id, label: option.label, hint: option.tokens, checked: option.selected, on_select: () => void set_auto_compact(model, option.percent) })),
          },
        ]}
      />
    </>
  );
};
