import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { chatgpt_usage_url, type ChatgptAccount } from "../../../shared/chatgpt.ts";
import type { ModelCatalog, ModelChoice, ModelEntry } from "../../../shared/models.ts";
import { class_names } from "../../components/class-names.ts";
import { Floating } from "../../components/Floating.tsx";
import { ChevronLeftIcon, OpenAiIcon } from "../../components/icons.tsx";
import { menu_keys, move_focus } from "../../components/Menu.tsx";
import { use_t } from "../../i18n/index.ts";
import { open_external } from "../../state/chat-actions.ts";
import { chatgpt_store } from "../../state/chatgpt.ts";
import { toggled_tier } from "../../state/model-choice.ts";
import { open_settings } from "../../state/ui.ts";
import { use_store } from "../../state/use-store.ts";
import { ClaudePlanFooter } from "./ClaudePlanFooter.tsx";
import { effort_label } from "./composer-hooks.ts";
import { EffortHead } from "./EffortHead.tsx";
import { EffortSlider } from "./EffortSlider.tsx";
import { choice_view, runs_on_claude_plan, runs_on_plan, with_model } from "./model-menu.ts";
import { ModelRows, ProviderRows } from "./ModelRows.tsx";
import { ProviderMark } from "./ProviderMark.tsx";
import { provider_groups, type ProviderGroup } from "./provider-groups.ts";
import { use_menu_room } from "./use-menu-room.ts";
import "./ModelMenu.css";

type Page = "effort" | "models";

export type ModelMenuView = Page | { provider: string };

type ModelMenuProps = {
  open: boolean;
  anchor: HTMLElement | null;
  catalog: ModelCatalog;
  choice: ModelChoice;
  view: ModelMenuView;
  on_view: (view: ModelMenuView) => void;
  on_choice: (choice: ModelChoice) => void;
  on_close: () => void;
};

type Heights = Record<Page, number>;

const effort_targets = ".model-menu-fast, .model-menu-toggle, .effort-slider-input";

const plan_text = (account: ChatgptAccount | null) => {
  if (account?.status !== "signed_in") {
    return "billing.not_signed_in";
  }
  return account.plan_enabled ? "billing.using_plan" : "billing.plan_off";
};

const PlanFooter = ({ on_close }: { on_close: () => void }) => {
  const t = use_t();
  const text = use_store(chatgpt_store, plan_text);
  const connected = text === "billing.using_plan";
  const act = () => {
    on_close();
    if (connected) {
      open_external(chatgpt_usage_url);
      return;
    }
    open_settings("general");
  };
  return (
    <div className="model-menu-plan">
      <span className="model-menu-plan-label">
        <OpenAiIcon size={14} />
        <span className="model-menu-plan-text">{t(text)}</span>
      </span>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="model-menu-plan-action"
        aria-label={connected ? t("billing.manage_usage_aria") : undefined}
        onClick={act}
      >
        {t(connected ? "billing.manage_usage" : "billing.open_settings")}
      </button>
    </div>
  );
};

export const ModelMenu = ({ open, anchor, catalog, choice, view, on_view, on_choice, on_close }: ModelMenuProps) => {
  const t = use_t();
  const effort_panel = useRef<HTMLDivElement>(null);
  const models_panel = useRef<HTMLDivElement>(null);
  const [heights, set_heights] = useState<Heights | null>(null);
  const [preview, set_preview] = useState<string | null>(null);
  const { model, effort } = choice_view(catalog, choice);
  const shown_model = choice.tier === "fast" ? choice_view(catalog, toggled_tier(choice, "fast")).model : model;
  const last_provider = useRef<string | null>(null);
  const groups = useMemo(() => provider_groups(catalog.models, model?.provider), [catalog.models, model?.provider]);
  const group = typeof view === "object" ? groups.find((entry) => entry.name === view.provider) : undefined;
  const show_plan = !group || group.name === model?.provider;
  const on_plan = show_plan && runs_on_plan(catalog, model);
  const on_claude_plan = show_plan && runs_on_claude_plan(catalog, model);
  const efforts = model?.efforts ?? [];
  const has_slider = efforts.length > 1;
  const shown: Page = has_slider && view === "effort" ? "effort" : "models";
  const heading = group?.name ?? t("composer.model_providers");
  if (preview !== null && (preview === effort || !open)) {
    set_preview(null);
  }
  const shown_effort = preview ?? effort;

  use_menu_room(open, anchor, models_panel);

  useLayoutEffect(() => {
    const effort_node = effort_panel.current;
    const models_node = models_panel.current;
    if (!open || !effort_node || !models_node) {
      return;
    }
    const measure = () => {
      const next = { effort: effort_node.offsetHeight, models: models_node.offsetHeight };
      set_heights((current) => (current && current.effort === next.effort && current.models === next.models ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(effort_node);
    observer.observe(models_node);
    return () => observer.disconnect();
  }, [open, group, on_plan, on_claude_plan]);

  useEffect(() => {
    if (!open) {
      last_provider.current = null;
      return;
    }
    if (shown === "effort") {
      effort_panel.current?.querySelector<HTMLElement>(".effort-slider-input")?.focus({ preventScroll: true });
      return;
    }
    const rows = models_panel.current?.querySelector<HTMLElement>(".model-menu-rows");
    if (!rows) {
      return;
    }
    const left = group ? null : last_provider.current;
    const row =
      (left && rows.querySelector<HTMLElement>(`[data-provider="${CSS.escape(left)}"]`)) ||
      (rows.querySelector<HTMLElement>('[aria-checked="true"]') ?? rows.querySelector<HTMLElement>(".menu-item"));
    if (!row) {
      return;
    }
    const focus = () => {
      rows.scrollTop = row.offsetTop - (rows.clientHeight - row.offsetHeight) / 2;
      row.focus({ preventScroll: true });
    };
    if (row.closest('[data-placed="false"]')) {
      const frame = requestAnimationFrame(focus);
      return () => cancelAnimationFrame(frame);
    }
    focus();
  }, [open, shown, group]);

  const browse = (picked: ProviderGroup) => {
    last_provider.current = picked.icon;
    on_view({ provider: picked.name });
  };

  const back = () => {
    if (group) {
      on_view("models");
    } else if (has_slider) {
      on_view("effort");
    }
  };

  const pick_model = (entry: ModelEntry) => {
    last_provider.current = null;
    set_preview(null);
    on_choice(with_model(choice, entry));
    if (entry.efforts.length > 1) {
      on_view("effort");
      return;
    }
    on_close();
  };

  const pick_effort = (index: number) => {
    const next = efforts[index];
    set_preview(next);
    on_choice({ ...choice, effort: next });
  };

  const on_key_down = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab") {
      event.preventDefault();
      on_close();
      return;
    }
    const step = menu_keys[event.key];
    if (shown === "models") {
      if (step !== undefined && models_panel.current) {
        event.preventDefault();
        move_focus(models_panel.current, step);
        return;
      }
      if (event.key === "ArrowRight" && event.target instanceof HTMLButtonElement && event.target.hasAttribute("data-provider")) {
        event.preventDefault();
        event.target.click();
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "Backspace") {
        event.preventDefault();
        back();
      }
      return;
    }
    const on_slider = event.target instanceof HTMLInputElement;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && effort_panel.current) {
      event.preventDefault();
      move_focus(effort_panel.current, event.key === "ArrowDown" ? 1 : -1, effort_targets);
      return;
    }
    if (event.key === "Enter" && on_slider) {
      event.preventDefault();
      on_close();
      return;
    }
    if (event.key === "ArrowRight" && !on_slider) {
      event.preventDefault();
      on_view("models");
    }
  };

  return (
    <Floating
      open={open}
      anchor={anchor}
      on_close={on_close}
      placement="top-start"
      className={class_names("menu composer-menu model-menu", (on_plan || on_claude_plan) && "has-plan-footer")}
      role="menu"
      label={t("composer.model_select")}
      on_key_down={on_key_down}
    >
      <div className="model-menu-views" data-view={shown} style={heights ? { height: heights[shown] } : undefined}>
        <div ref={effort_panel} className="model-menu-view" data-active={shown === "effort"} inert={shown !== "effort"}>
          <EffortHead
            effort={shown_effort}
            model={shown_model?.label ?? t("composer.model_fallback")}
            fast={model?.tiers?.fast ? choice.tier === "fast" : null}
            on_fast={() => on_choice(toggled_tier(choice, "fast"))}
            on_models={() => on_view("models")}
          />
          {has_slider && (
            <EffortSlider
              index={Math.max(0, efforts.indexOf(shown_effort))}
              count={efforts.length}
              label={t("composer.model_effort")}
              value_text={effort_label(t, shown_effort)}
              on_change={pick_effort}
            />
          )}
        </div>
        <div
          ref={models_panel}
          className="model-menu-view model-menu-models"
          data-active={shown === "models"}
          inert={shown !== "models"}
          role="group"
          aria-label={heading}
        >
          {group || has_slider ? (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="menu-section-label model-menu-back"
              aria-label={`${t("commands.back")} · ${t(group ? "composer.model_providers" : "composer.model_effort")}`}
              onClick={back}
            >
              <ChevronLeftIcon size={14} />
              {group && <ProviderMark id={group.icon} size={16} />}
              <span>{heading}</span>
            </button>
          ) : (
            <div className="menu-section-label">{heading}</div>
          )}
          {group ? (
            <ModelRows key={group.name} models={group.models} chosen={choice.model} on_pick={pick_model} />
          ) : (
            <ProviderRows groups={groups} current={model?.provider} on_browse={browse} />
          )}
        </div>
      </div>
      {on_plan && <PlanFooter on_close={on_close} />}
      {on_claude_plan && <ClaudePlanFooter on_close={on_close} />}
    </Floating>
  );
};
