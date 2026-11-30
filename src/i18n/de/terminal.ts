import type { terminal as en } from "../en/terminal.ts";

export const terminal: Record<keyof typeof en, string> = {
  "terminal.title": "Terminal",
  "terminal.title_n": "Terminal {n}",
  "terminal.open": "Terminal",
  "terminal.new": "Neues Terminal",
  "terminal.close": "Terminal schließen",
  "terminal.close_tab": "Tab schließen",
  "terminal.exited": "Prozess mit Code {code} beendet",
  "terminal.start_failed": "Das Terminal konnte nicht starten",
  "terminal.tabs": "Terminal-Tabs",
};
