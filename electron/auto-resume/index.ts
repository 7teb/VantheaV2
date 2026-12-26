import { powerMonitor } from "electron";
import type { ClaudePlanUsage } from "../../shared/claude.ts";
import { save_auto_resume } from "../chats/auto-resume.ts";
import { get_chat, list_chats } from "../chats/store.ts";
import { read_claude_usage } from "../claude/usage.ts";
import { get_settings, on_settings_changed } from "../settings/store.ts";
import { error_text } from "../storage/coerce.ts";
import { claude_plan_model } from "../turn/request.ts";
import { launch_internal_turn } from "../turn/run.ts";
import { auto_resume_text } from "./prompt.ts";
import { create_resumer, type Resumer } from "./resumer.ts";

type Running = { resumer: Resumer; stop: () => void };

let current: Running | null = null;

const shared_usage = (signal: AbortSignal): (() => Promise<ClaudePlanUsage>) => {
  let reading: Promise<ClaudePlanUsage> | null = null;
  return () => {
    reading ??= read_claude_usage(signal).finally(() => {
      reading = null;
    });
    return reading;
  };
};

export const start_auto_resume = (tools_ready: Promise<void>): void => {
  const closing = new AbortController();
  const resumer = create_resumer({
    enabled: () => get_settings().auto_resume,
    metas: list_chats,
    chat: get_chat,
    plan_model: claude_plan_model,
    usage: shared_usage(closing.signal),
    save: save_auto_resume,
    launch: async (chat_id, plan) => (await launch_internal_turn(chat_id, "auto_resume", auto_resume_text[get_settings().language], { plan })) !== null,
  });
  const poke = () => resumer.poke();
  let was_on = get_settings().auto_resume;
  const stop_settings = on_settings_changed(({ auto_resume }) => {
    if (was_on && !auto_resume) {
      resumer.clear_all().catch((error: unknown) => console.error(`[auto-resume] dropping the pending resumes failed: ${error_text(error)}`));
    }
    was_on = auto_resume;
  });
  powerMonitor.on("resume", poke);
  powerMonitor.on("unlock-screen", poke);
  current = {
    resumer,
    stop: () => {
      closing.abort(new Error("the app is closing"));
      resumer.stop();
      stop_settings();
      powerMonitor.off("resume", poke);
      powerMonitor.off("unlock-screen", poke);
    },
  };
  tools_ready
    .then(() => {
      if (!closing.signal.aborted) {
        resumer.start();
      }
    })
    .catch((error: unknown) => console.error(`[auto-resume] starting after the MCP servers settled failed: ${error_text(error)}`));
};

export const stop_auto_resume = (): void => {
  current?.stop();
  current = null;
};

export const auto_resume_turn_ended = (chat_id: string, message_id: string): void => {
  current?.resumer.turn_ended(chat_id, message_id).catch((error: unknown) => console.error(`[auto-resume] checking the ended turn of chat ${chat_id} failed: ${error_text(error)}`));
};

export const set_auto_resume = async (chat_id: string, message_id: string, on: boolean): Promise<void> => {
  if (!current) {
    throw new Error("auto resume runs only in the app window");
  }
  await current.resumer.set(chat_id, message_id, on);
};
