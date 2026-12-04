import type { ToolContext } from "../tools/types.ts";
import { command_pass } from "./command-review.ts";
import type { CommandDecision } from "./decide.ts";
import type { PinChange } from "./source-read.ts";

export const mcp_command_gate = async (command: string, ctx: ToolContext, changed: PinChange[]): Promise<CommandDecision> => {
  ctx.signal.throwIfAborted();
  return command_pass(ctx, { command, cwd: ctx.execution_cwd || ".", background: false, shell: "unknown" }, changed);
};
