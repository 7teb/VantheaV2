import type { team as en } from "../en/team.ts";

export const team: Record<keyof typeof en, string> = {
  "team.open": "Team öffnen",
  "team.stop": "Team stoppen",
  "team.size_one": "1 Agent",
  "team.size_other": "{n} Agents",
  "team.running_one": "1 läuft",
  "team.running_other": "{n} laufen",
  "team.failed": "{n} fehlgeschlagen",
  "team.done": "{n} fertig",
  "team.more": "+{n}",
  "team.main": "Hauptagent",
  "team.main_stop": "Alle Agents stoppen",
  "team.main_stop_title": "Alle Agents stoppen?",
  "team.main_stop_detail_one": "1 laufender Agent des Hauptagenten wird gestoppt.",
  "team.main_stop_detail_other": "{n} laufende Agents des Hauptagenten werden gestoppt.",
};
