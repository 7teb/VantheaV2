import type { GrantScope } from "../../shared/approval.ts";

export type GrantTarget = { server: string; tool: string; shell: boolean };

const whole_server = "server";

const chats = new Map<string, Map<string, Set<string>>>();

const tool_key = (tool: string) => `tool:${tool}`;

export const clear_mcp_chat = (chat_id: string) => {
  chats.delete(chat_id);
};

export const clear_server_grants = (server: string) => {
  for (const [chat_id, servers] of chats) {
    servers.delete(server);
    if (!servers.size) {
      chats.delete(chat_id);
    }
  }
};

export const has_grant = (chat_id: string, call: GrantTarget) => {
  const keys = call.shell ? undefined : chats.get(chat_id)?.get(call.server);
  return Boolean(keys && (keys.has(whole_server) || keys.has(tool_key(call.tool))));
};

export const record_grant = (chat_id: string, call: GrantTarget, grant: GrantScope) => {
  if (call.shell || (grant !== "chat" && grant !== "session")) {
    return;
  }
  const servers = chats.get(chat_id) ?? new Map<string, Set<string>>();
  const keys = servers.get(call.server) ?? new Set<string>();
  keys.add(grant === "session" ? whole_server : tool_key(call.tool));
  servers.set(call.server, keys);
  chats.set(chat_id, servers);
};
