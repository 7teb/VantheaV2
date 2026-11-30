import type { projects as en } from "../en/projects.ts";

export const projects: Record<keyof typeof en, string> = {
  "projects.options": "Projekt-Optionen",
  "projects.delete": "Projekt löschen",
  "projects.delete_confirm_chats": "Wirklich löschen, mit {n} Chats?",
  "projects.add": "Projekt hinzufügen",
  "projects.create": "Projekt erstellen",
  "projects.add_existing": "Vorhandenen Ordner hinzufügen",
  "projects.rename_label": "Projektname",
  "projects.delete_title": "Dieses Projekt löschen?",
  "projects.create_title": "Projekt erstellen",
  "projects.name_placeholder": "Projektname",
  "projects.folder_label": "Ordner",
  "projects.folder_empty": "Ohne Ordner legt VantheaX Dokumente\\VantheaX\\{name} an und richtet darin Git ein, wenn Git installiert ist.",
  "projects.folder_add": "Ordner hinzufügen",
  "projects.folder_drop": "Ordner hier ablegen oder",
  "projects.folder_remove": "Ordner entfernen",
  "projects.create_submit": "Projekt erstellen",
  "projects.create_failed": "Das Projekt konnte nicht angelegt werden: {error}",
};
