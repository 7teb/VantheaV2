import { ScheduledIcon } from "../../components/icons.tsx";
import { use_t } from "../../i18n/index.ts";
import { open_scheduled, ui_store } from "../../state/ui.ts";
import { use_store } from "../../state/use-store.ts";
import { AgendaPeek } from "./AgendaPeek.tsx";
import "./scheduled-sidebar.css";

export const ScheduledNav = () => {
  const t = use_t();
  const current = use_store(ui_store, (state) => state.scheduled_open);
  return (
    <div className="agenda-nav" data-current={current}>
      <button type="button" className="sidebar-nav-button scheduled-nav" aria-current={current ? "page" : undefined} onClick={open_scheduled}>
        <ScheduledIcon bright />
        <span className="sidebar-nav-label">{t("sidebar.scheduled")}</span>
      </button>
      <AgendaPeek />
    </div>
  );
};
