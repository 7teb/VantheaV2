import type { EventName, InvokeName, SendName } from "./ipc/index.ts";

export const remote_refused: ReadonlySet<InvokeName | SendName> = new Set<InvokeName | SendName>([
  "window:minimize",
  "window:toggle_maximize",
  "window:close",
  "window:fullscreen",
  "window:state",
  "window:zoom",
  "shell:open_external",
  "shell:reveal_path",
  "projects:choose",
  "projects:pick_folder",
  "projects:open",
  "storage:pick",
  "storage:apply",
  "artifacts:export",
  "mcp:detect_folder",
  "skills:open_folder",
  "files:reveal",
  "browser:tabs",
  "browser:open",
  "browser:close",
  "browser:select",
  "browser:load",
  "browser:history",
  "browser:freeze",
  "browser:viewport",
  "computer:stop",
  "computer:indicator_size",
  "remote:status",
  "remote:set_enabled",
  "remote:renew_link",
  "chatgpt:sign_in",
  "chatgpt:cancel_sign_in",
  "chatgpt:sign_out",
]);

export const remote_local_channels: ReadonlySet<InvokeName> = new Set<InvokeName>(["window:state", "shell:open_external", "artifacts:export"]);

export const remote_hidden_events: ReadonlySet<EventName> = new Set<EventName>(["window:changed", "remote:changed", "browser:changed", "browser:show", "scheduled:open_chat", "storage:progress"]);
