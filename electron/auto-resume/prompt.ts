import type { Language } from "../../shared/settings.ts";

export const auto_resume_text: Record<Language, string> = {
  en: "The last turn ended because I hit my Claude usage limit. The limit has reset now, please continue where you stopped.",
  de: "Der letzte Turn ist abgebrochen, weil mein Claude-Limit erreicht war. Das Limit ist jetzt zurückgesetzt, bitte mach da weiter, wo du aufgehört hast.",
};

export const auto_resume_content = (text: string): string =>
  `${text}\n\n[Sent by VantheaX's auto resume at the limit reset, so the user may be away. Keep answering in the language of the conversation before this message.]`;
