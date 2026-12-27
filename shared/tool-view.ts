import type { Todo } from "./chat.ts";
import type { ClaudeLimit } from "./claude.ts";
import type { HookAction, HookFields, ScopedHook } from "./hooks.ts";
import type { PeerType } from "./peer-notes.ts";
import type { AskQuestion } from "./questions.ts";
import type { ScheduledAction, ScheduledCard, ScheduledTaskView } from "./scheduled.ts";
import type { WorkflowStatus } from "./workflow.ts";

export type DiffLine = { kind: "context" | "add" | "remove" | "gap"; text: string; old_line: number | null; new_line: number | null };

export type GrepMatch = { path: string; line: number; text: string };

export type OutlineSymbol = { kind: string; name: string; line: number; depth: number };

export type WebSource = { title: string; url: string; snippet: string; published_date?: string };

export type WebFailure = { url: string; error: string };

export type GeneratedImage = { id: string; width: number | null; height: number | null };

export type ShownImage = { id: string; path: string; width: number | null; height: number | null };

export type ModelPrice = {
  id: string;
  label: string;
  provider: string;
  endpoint: string;
  input: number | null;
  output: number | null;
  cache_read: number | null;
  long_context: { min_prompt_tokens: number; input: number | null; output: number | null } | null;
  context_length: number;
  efforts: string[];
  audio?: true;
  note: string;
  error: string;
  plan?: true;
  claude_plan?: true;
};

export type PeerOutcome = "queued" | "held" | "denied" | "declined" | "not_running" | "duplicate";

export type StartedAgent = { agent_id: string; run_id: string; name: string; topic: string; lead: boolean };

export type ComputerShotRef = { message_id: string; call_id: string };

export type ComputerButton = "left" | "right" | "middle";

export type ComputerView =
  | { kind: "computer"; action: "screenshot"; image_w: number; image_h: number }
  | { kind: "computer"; action: "click"; x: number; y: number; button: ComputerButton; count: 1 | 2 | 3; modifiers: string[]; shot?: ComputerShotRef }
  | { kind: "computer"; action: "move" | "scroll"; x: number; y: number; shot?: ComputerShotRef }
  | { kind: "computer"; action: "drag"; x: number; y: number; to_x: number; to_y: number; button: ComputerButton; shot?: ComputerShotRef }
  | { kind: "computer"; action: "type" | "key" | "wait" };

export type ToolView =
  | { kind: "files"; root: string; files: string[]; directories: number; truncated: boolean }
  | { kind: "read"; path: string; start_line: number; end_line: number; total_lines: number; truncated: boolean; content?: string }
  | { kind: "grep"; query: string; matches: GrepMatch[]; total: number; truncated: boolean; incomplete?: boolean }
  | { kind: "outline"; path: string; symbols: OutlineSymbol[] }
  | { kind: "edit"; path: string; created: boolean; added: number; removed: number; diff: DiffLine[] }
  | {
      kind: "command";
      shell: string;
      command: string;
      cwd: string;
      exit_code: number | null;
      output: string;
      timed_out: boolean;
      duration_ms: number;
    }
  | { kind: "background"; shell: string; task_id: string; command: string; status: string; output_tail: string }
  | { kind: "agent"; agent_id: string; run_id: string; name: string; status: string; report: string }
  | { kind: "agents"; agents: StartedAgent[] }
  | { kind: "workflow"; run_id: string; name: string; status: WorkflowStatus; script_path: string }
  | { kind: "peer_message"; message_id: string; to_name: string; to_id: string; type: PeerType; about: string; summary: string; outcome: PeerOutcome }
  | { kind: "todos"; todos: Todo[] }
  | { kind: "plan"; text: string }
  | { kind: "web_search"; query: string; depth: "basic" | "advanced"; answer: string; sources: WebSource[]; urls?: string[]; failed?: WebFailure[] }
  | { kind: "image"; images: GeneratedImage[] }
  | { kind: "generated_images"; images: GeneratedImage[] }
  | { kind: "shown_images"; images: ShownImage[] }
  | { kind: "browser"; action: string; url: string; title: string; detail: string; output?: string }
  | ComputerView
  | { kind: "mcp"; server: string; tool: string; text: string; is_error: boolean }
  | { kind: "tool_load"; names: string[]; query?: string; text?: string }
  | { kind: "memory"; action: "remember" | "forget" | "list"; text: string }
  | { kind: "hooks"; action: HookAction | "list"; hooks: ScopedHook[]; previous: HookFields | null }
  | { kind: "scheduled_tasks"; action: ScheduledAction | "list"; tasks: ScheduledTaskView[]; previous: ScheduledCard | null }
  | { kind: "skill"; action: "read" | "install"; name: string }
  | { kind: "models"; models: ModelPrice[] }
  | { kind: "claude_usage"; limits: ClaudeLimit[] }
  | { kind: "questions"; questions: AskQuestion[] }
  | { kind: "visual"; title: string; code: string }
  | { kind: "text"; text: string };

export type ToolViewKind = ToolView["kind"];
