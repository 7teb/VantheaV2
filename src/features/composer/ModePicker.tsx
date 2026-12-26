import { useState } from "react";
import type { PermissionMode } from "../../../shared/chat.ts";
import { HandIcon, ShieldAlertIcon, ShieldCheckIcon, type IconComponent } from "../../components/icons.tsx";
import { Menu, type MenuItem } from "../../components/Menu.tsx";
import { Skeleton } from "../../components/Skeleton.tsx";
import { Tooltip } from "../../components/Tooltip.tsx";
import { use_t } from "../../i18n/index.ts";
import type { MessageKey } from "../../i18n/translate.ts";
import { settings_store, update_settings } from "../../state/settings.ts";
import { use_store } from "../../state/use-store.ts";

export const mode_options: { id: PermissionMode; icon: IconComponent; label: MessageKey; hint: MessageKey }[] = [
  { id: "ask", icon: HandIcon, label: "composer.permission_ask", hint: "composer.permission_ask_desc" },
  { id: "auto", icon: ShieldCheckIcon, label: "composer.permission_auto", hint: "composer.permission_auto_desc" },
  { id: "full", icon: ShieldAlertIcon, label: "composer.permission_full", hint: "composer.permission_full_desc" },
];

export const ModePicker = () => {
  const t = use_t();
  const [anchor, set_anchor] = useState<HTMLButtonElement | null>(null);
  const [open, set_open] = useState(false);
  const mode = use_store(settings_store, (state) => state?.mode ?? null);

  if (mode === null) {
    return <Skeleton width={72} height="var(--size-control)" radius={9} />;
  }

  const current = mode_options.find((entry) => entry.id === mode) ?? mode_options[0];
  const Icon = current.icon;

  const mode_items: MenuItem[] = mode_options.map((entry) => {
    const EntryIcon = entry.icon;
    return {
      id: entry.id,
      label: t(entry.label),
      icon: <EntryIcon />,
      checked: entry.id === mode,
      on_select: () => {
        void update_settings({ mode: entry.id });
      },
    };
  });

  return (
    <>
      <Tooltip label={t(current.hint)} placement="top-center">
        <button
          ref={set_anchor}
          type="button"
          className="composer-chip"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t("composer.permission_title")}
          data-open={open}
          data-mode={mode}
          onClick={() => set_open(!open)}
        >
          <Icon className="composer-chip-mode-icon" />
          <span className="composer-chip-label">{t(current.label)}</span>
        </button>
      </Tooltip>
      <Menu
        open={open}
        anchor={anchor}
        label={t("composer.permission_title")}
        sections={[{ id: "modes", label: t("composer.permission_title"), items: mode_items }]}
        on_close={() => set_open(false)}
        placement="top-start"
        min_width={220}
        className="composer-menu"
      />
    </>
  );
};
