import { useState } from "react";
import type { McpServerStatus, McpToolStatus } from "../../../../shared/ipc/extensions.ts";
import { Toggle } from "../../../components/Toggle.tsx";
import { use_t } from "../../../i18n/index.ts";
import { set_mcp_tool } from "../../../state/extensions.ts";
import { ipc_error_text } from "./ipc-error.ts";

const ToolRow = ({ server, tool, on_error }: { server: string; tool: McpToolStatus; on_error: (text: string) => void }) => {
  const t = use_t();
  const apply = async (enabled: boolean) => {
    try {
      await set_mcp_tool(server, tool.name, enabled);
    } catch (failure) {
      console.error(`[settings] mcp:set_tool failed for ${server}/${tool.name}`, enabled, failure);
      on_error(ipc_error_text(failure));
    }
  };

  return (
    <div className="mcp-tool" data-enabled={tool.enabled}>
      <div className="mcp-tool-text">
        <div className="mcp-tool-name">{tool.name}</div>
        {tool.description && (
          <div className="mcp-tool-description">
            {tool.description}
          </div>
        )}
      </div>
      <Toggle checked={tool.enabled} label={t("mcp.tool_enabled", { x: tool.name })} on_change={(enabled) => void apply(enabled)} />
    </div>
  );
};

export const McpToolList = ({ server }: { server: McpServerStatus }) => {
  const [error, set_error] = useState<string | null>(null);

  return (
    <div className="mcp-tools">
      {server.tools.map((tool) => (
        <ToolRow key={tool.name} server={server.name} tool={tool} on_error={set_error} />
      ))}
      {error && <div className="pane-item-error">{error}</div>}
    </div>
  );
};
