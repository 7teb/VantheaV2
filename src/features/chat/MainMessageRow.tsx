import { memo } from "react";
import { use_t } from "../../i18n/index.ts";
import { MessageRow } from "./MessageRow.tsx";

export const MainMessageRow = memo(({ text }: { text: string }) => {
  const t = use_t();
  return <MessageRow label={t("agent.main_message")} kind="" text={text} />;
});
