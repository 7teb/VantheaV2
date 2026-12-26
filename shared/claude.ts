export type ClaudeStatus = "unknown" | "missing" | "signed_out" | "signed_in" | "other_login" | "error";

export type ClaudeAccount = {
  status: ClaudeStatus;
  email: string | null;
  subscription: string | null;
  auth_method: string | null;
  login_command: string;
  detail: string;
};

export type ClaudeLimit = { window: "five_hours" | "week"; model: string | null; used: number; resets_at: string | null };

export type ClaudePlanUsage = { subscription: string | null; limits: ClaudeLimit[] };
