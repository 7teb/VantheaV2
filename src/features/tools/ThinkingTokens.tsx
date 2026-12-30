import { compact_tokens } from "../../components/token-count.ts";
import { use_t } from "../../i18n/index.ts";
import "./ThinkingTokens.css";

export const ThinkingTokens = ({ tokens }: { tokens: number | undefined }) => {
  const t = use_t();
  return tokens ? <span className="thinking-tokens">{t("chat.thinking_tokens", { n: compact_tokens(tokens) })}</span> : null;
};
