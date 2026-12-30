import type { TurnError, TurnErrorKind } from "../../../shared/chat.ts";
import {
  AppWindowIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  CircleSlashIcon,
  CircleXIcon,
  ClockIcon,
  CloudAlertIcon,
  CloudOffIcon,
  CoinsIcon,
  CubeIcon,
  FoldVerticalIcon,
  GaugeIcon,
  HookIcon,
  HourglassIcon,
  KeyIcon,
  LayersIcon,
  LockIcon,
  MessageSquareIcon,
  PlugIcon,
  ShieldAlertIcon,
  SquareTerminalToolIcon,
  type IconComponent,
} from "../../components/icons.tsx";
import type { MessageKey } from "../../i18n/translate.ts";

export type ErrorAction = "retry" | "settings" | "usage" | "credits" | "compact" | "resume" | null;

export type ErrorLook = { title: MessageKey; icon: IconComponent; action: ErrorAction };

export const error_looks: Record<TurnErrorKind, ErrorLook> = {
  rate_limited: { title: "chat.error_rate_limited", icon: ClockIcon, action: "retry" },
  provider_unavailable: { title: "chat.error_provider_unavailable", icon: CloudOffIcon, action: "retry" },
  unreachable: { title: "chat.error_unreachable", icon: PlugIcon, action: "retry" },
  stream_interrupted: { title: "chat.error_stream_interrupted", icon: CloudAlertIcon, action: "retry" },
  timeout: { title: "chat.error_timeout", icon: HourglassIcon, action: "retry" },
  empty_answer: { title: "chat.error_empty_answer", icon: MessageSquareIcon, action: "retry" },
  incomplete: { title: "chat.error_incomplete", icon: CircleSlashIcon, action: "retry" },
  context_limit: { title: "chat.error_context_limit", icon: FoldVerticalIcon, action: "compact" },
  too_large: { title: "chat.error_too_large", icon: LayersIcon, action: null },
  policy: { title: "chat.error_policy", icon: ShieldAlertIcon, action: null },
  no_key: { title: "chat.error_no_key", icon: KeyIcon, action: "settings" },
  auth: { title: "chat.error_auth", icon: KeyIcon, action: "settings" },
  access: { title: "chat.error_access", icon: LockIcon, action: "settings" },
  credits: { title: "chat.error_credits", icon: CoinsIcon, action: "credits" },
  not_found: { title: "chat.error_not_found", icon: CubeIcon, action: null },
  bad_request: { title: "chat.error_bad_request", icon: CircleXIcon, action: null },
  unexplained: { title: "chat.error_unexplained", icon: CircleHelpIcon, action: "retry" },
  app_closed: { title: "chat.error_app_closed", icon: AppWindowIcon, action: null },
  hook: { title: "hooks.error_turn", icon: HookIcon, action: null },
  internal: { title: "chat.error_internal", icon: CircleAlertIcon, action: "retry" },
  plan_auth: { title: "chat.error_plan_auth", icon: KeyIcon, action: "settings" },
  plan_limit: { title: "chat.error_plan_limit", icon: GaugeIcon, action: "usage" },
  plan_blocked: { title: "chat.error_plan_blocked", icon: LockIcon, action: "settings" },
  plan_model: { title: "chat.error_plan_model", icon: CubeIcon, action: null },
  claude_auth: { title: "chat.error_claude_auth", icon: KeyIcon, action: "settings" },
  claude_limit: { title: "chat.error_claude_limit", icon: GaugeIcon, action: "resume" },
  claude_blocked: { title: "chat.error_claude_blocked", icon: LockIcon, action: "settings" },
  claude_model: { title: "chat.error_claude_model", icon: CubeIcon, action: null },
  claude_process: { title: "chat.error_claude_process", icon: SquareTerminalToolIcon, action: "retry" },
  claude_error: { title: "chat.error_claude_error", icon: CircleAlertIcon, action: "retry" },
};

const missing_key_message = "No OpenRouter API key is set. Add one in Settings.";

export const shown_kind = (error: TurnError): TurnErrorKind => (error.kind === "auth" && error.message === missing_key_message ? "no_key" : error.kind);
