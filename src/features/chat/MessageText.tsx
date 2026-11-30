import { Markdown } from "../../components/Markdown.tsx";
import "./AgentNoteRow.css";

export const MessageText = ({ kind, text }: { kind: string; text: string }) => (
  <div className="agent-note-body">
    {kind && <div className="message-kind">{kind}</div>}
    <Markdown text={text} className="agent-note-markdown" />
  </div>
);
