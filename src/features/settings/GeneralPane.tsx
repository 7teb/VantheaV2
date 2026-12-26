import { useState } from "react";
import type { BillingMode, ClaudeBillingMode, Language } from "../../../shared/settings.ts";
import { Segmented, type SegmentedOption } from "../../components/Segmented.tsx";
import { Skeleton } from "../../components/Skeleton.tsx";
import { Toggle } from "../../components/Toggle.tsx";
import { use_t } from "../../i18n/index.ts";
import { settings_store, update_settings } from "../../state/settings.ts";
import { use_store } from "../../state/use-store.ts";
import { AccentRow } from "./AccentRow.tsx";
import { BalanceLine } from "./BalanceLine.tsx";
import { ChatgptRow } from "./panes/ChatgptRow.tsx";
import { ClaudeRow } from "./panes/ClaudeRow.tsx";
import { ReviewGroup } from "./panes/ReviewGroup.tsx";
import { SecretRow } from "./panes/SecretRow.tsx";
import { SettingsGroup, SettingsRow } from "./SettingsLayout.tsx";
import "./GeneralPane.css";

const language_options: SegmentedOption<Language>[] = [
  { id: "en", label: "English" },
  { id: "de", label: "Deutsch" },
];

export const GeneralPane = () => {
  const t = use_t();
  const language = use_store(settings_store, (view) => view?.language ?? null);
  const billing = use_store(settings_store, (view) => view?.billing ?? "api");
  const claude_billing = use_store(settings_store, (view) => view?.claude_billing ?? "api");
  const auto_resume = use_store(settings_store, (view) => view?.auto_resume ?? true);
  const has_key = use_store(settings_store, (view) => view?.secrets.openrouter ?? false);
  const sound = use_store(settings_store, (view) => view?.notification_sound ?? true);
  const suggest_next = use_store(settings_store, (view) => view?.suggest_next ?? true);
  const [revision, set_revision] = useState(0);

  if (language === null) {
    return (
      <SettingsGroup>
        {[0, 1, 2].map((row) => (
          <div key={row} className="settings-row">
            <Skeleton width={140} height={13} radius={5} />
            <Skeleton width={180} height={30} radius={9} />
          </div>
        ))}
      </SettingsGroup>
    );
  }

  const billing_options: SegmentedOption<BillingMode>[] = [
    { id: "api", label: t("billing.mode_api") },
    { id: "chatgpt", label: t("billing.mode_plan") },
  ];

  const claude_billing_options: SegmentedOption<ClaudeBillingMode>[] = [
    { id: "api", label: t("billing.mode_api") },
    { id: "claude", label: t("billing.mode_claude_plan") },
  ];

  const any_plan = billing === "chatgpt" || claude_billing === "claude";

  return (
    <>
      <SettingsGroup>
        <SettingsRow label={t("settings.language")} hint={t("settings.language_sub")}>
          <Segmented
            className="language-switch"
            options={language_options}
            value={language}
            label={t("settings.language")}
            on_change={(next) => update_settings({ language: next })}
          />
        </SettingsRow>
        <SettingsRow label={t("settings.suggest_next")} hint={t("settings.suggest_next_sub")}>
          <Toggle checked={suggest_next} label={t("settings.suggest_next")} on_change={(enabled) => void update_settings({ suggest_next: enabled })} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup label={t("billing.title")}>
        <SettingsRow label={t("billing.mode")}>
          <Segmented
            className="billing-switch"
            options={billing_options}
            value={billing}
            label={t("billing.mode")}
            on_change={(next) => update_settings({ billing: next })}
          />
        </SettingsRow>
        <ChatgptRow />
        <SettingsRow label={t("billing.claude_mode")}>
          <Segmented
            className="billing-switch"
            options={claude_billing_options}
            value={claude_billing}
            label={t("billing.claude_mode")}
            on_change={(next) => update_settings({ claude_billing: next })}
          />
        </SettingsRow>
        <ClaudeRow />
        {claude_billing === "claude" && (
          <SettingsRow label={t("billing.auto_resume")} hint={t("billing.auto_resume_sub")}>
            <Toggle checked={auto_resume} label={t("billing.auto_resume")} on_change={(enabled) => void update_settings({ auto_resume: enabled })} />
          </SettingsRow>
        )}
        <SecretRow
          name="openrouter"
          label={t("settings.api_key")}
          stored={has_key}
          placeholder={t("settings.key_placeholder")}
          hint={any_plan ? t("billing.key_hint_plan") : undefined}
          on_saved={() => set_revision((value) => value + 1)}
        />
        <SettingsRow label={t("settings.balance")}>
          <BalanceLine has_key={has_key} revision={revision} />
        </SettingsRow>
      </SettingsGroup>
      <ReviewGroup />
      <SettingsGroup label={t("settings.appearance")}>
        <AccentRow />
      </SettingsGroup>
      <SettingsGroup label={t("settings.notifications")}>
        <SettingsRow label={t("settings.notify_sound")} hint={t("settings.notify_sound_sub")}>
          <Toggle checked={sound} label={t("settings.notify_sound")} on_change={(enabled) => void update_settings({ notification_sound: enabled })} />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
};
