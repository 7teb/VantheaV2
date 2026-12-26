import type { BrowserTab } from "./state.ts";

export const rest_after_ms = 30000;

type ActiveTab = Pick<BrowserTab, "guest" | "surface" | "host" | "busy" | "resting" | "rest_timer">;

const closed = (tab: ActiveTab): boolean => tab.guest.isDestroyed() || tab.surface.isDestroyed();

const wake = (tab: ActiveTab) => {
  if (!tab.resting) {
    return;
  }
  tab.resting = false;
  tab.guest.setBackgroundThrottling(false);
  tab.surface.showInactive();
};

const rest = (tab: ActiveTab) => {
  tab.rest_timer = null;
  if (closed(tab)) {
    return;
  }
  tab.resting = true;
  tab.guest.setBackgroundThrottling(true);
  tab.surface.hide();
};

export const stop_rest = (tab: ActiveTab) => {
  if (tab.rest_timer) {
    clearTimeout(tab.rest_timer);
  }
  tab.rest_timer = null;
};

export const settle_tab = (tab: ActiveTab) => {
  stop_rest(tab);
  if (closed(tab)) {
    return;
  }
  wake(tab);
  if (tab.busy === 0 && tab.host === tab.surface) {
    tab.rest_timer = setTimeout(() => rest(tab), rest_after_ms);
  }
};

export const hold_tab = async <T>(tab: ActiveTab, work: () => Promise<T>): Promise<T> => {
  tab.busy += 1;
  settle_tab(tab);
  try {
    return await work();
  } finally {
    tab.busy -= 1;
    settle_tab(tab);
  }
};
