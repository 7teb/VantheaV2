import type { McpTier } from "./approval.ts";
import type { PermissionMode } from "./chat.ts";
import type { HooksConfig } from "./hooks.ts";

export type Language = "en" | "de";

export type Personality = "pragmatic" | "friendly" | "cynical";

export const billing_modes = ["api", "chatgpt"] as const;

export type BillingMode = (typeof billing_modes)[number];

export const claude_billing_modes = ["api", "claude"] as const;

export type ClaudeBillingMode = (typeof claude_billing_modes)[number];

export const review_routes = ["api", "plan"] as const;

export type ReviewRoute = (typeof review_routes)[number];

export type ReviewSetting = { model: string; route: ReviewRoute };

export type ProjectEntry = { path: string; name: string; pinned: boolean; folder_id: string };

export type McpServerConfig = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  enabled: boolean;
  skip_review: boolean;
};

export type McpToolOverride = { risk: McpTier | null; enabled: boolean };

export type ModelContext = { limit: number | null; compact_percent: number };

export const min_context_limit = 16000;

export const compact_percent_range = { min: 50, max: 95 } as const;

export const mcp_tool_key = (server: string, tool: string) => `${server}/${tool}`;

export type Settings = {
  language: Language;
  model: string;
  effort: string;
  mode: PermissionMode;
  projects: ProjectEntry[];
  personality: Personality;
  custom_instructions: string;
  notification_sound: boolean;
  accent_color: string;
  memory: { enabled: boolean };
  web_search: { enabled: boolean; max_results: number; topic: "general" | "news" };
  image_gen: { enabled: boolean; model: string; quality: "auto" | "low" | "medium" | "high" };
  mcp_servers: Record<string, McpServerConfig>;
  mcp_tools: Record<string, McpToolOverride>;
  skills: { disabled: string[] };
  model_context: Record<string, ModelContext>;
  hooks: HooksConfig;
  billing: BillingMode;
  inactive_billing_model: string;
  claude_billing: ClaudeBillingMode;
  review: ReviewSetting;
};

export const is_accent_color = (value: string): boolean => /^#[0-9a-f]{6}$/.test(value);

export type SecretName = "openrouter" | "tavily";

export type SettingsView = Settings & { secrets: Record<SecretName, boolean> };

export type SettingsPatch = Partial<{
  [K in keyof Settings]: Settings[K] extends unknown[] ? Settings[K] : Settings[K] extends object ? Partial<Settings[K]> : Settings[K];
}>;

export type Balance = { limit: number | null; usage: number; remaining: number | null };
