import { class_names } from "../../../components/class-names.ts";
import { use_t } from "../../../i18n/index.ts";
import "../../chat/UserMessage.css";
import "./agent-messages.css";

export type OwnMessageStatus = "sent" | "seen" | "failed";

type AgentOwnMessageProps = { text: string; status: OwnMessageStatus | null; entering?: boolean };

export const AgentOwnMessage = ({ text, status, entering = false }: AgentOwnMessageProps) => {
  const t = use_t();
  return (
    <div className={class_names("agent-own-message", entering && "is-entering")}>
      <div className="user-bubble">{text}</div>
      {status && (
        <div key={status} className="agent-own-status" data-status={status} role="status">
          {t(`agent.message_${status}`)}
        </div>
      )}
    </div>
  );
};
