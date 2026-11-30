import { memo } from "react";
import type { PeerMessage } from "../../../shared/peer-notes.ts";
import { use_t } from "../../i18n/index.ts";
import { MessageRow } from "./MessageRow.tsx";

export const PeerMessageRow = memo(({ message }: { message: PeerMessage }) => {
  const t = use_t();
  return <MessageRow label={t("agent.peer_from")} kind={t(`agent.peer_type_${message.type}`)} text={message.text} />;
});
