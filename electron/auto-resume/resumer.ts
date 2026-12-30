import { manual_compaction_only, type AssistantMessage, type AutoResume, type Chat, type ChatMeta } from "../../shared/chat.ts";
import type { ClaudePlanUsage } from "../../shared/claude.ts";
import type { ModelEntry } from "../../shared/models.ts";
import { error_text } from "../storage/coerce.ts";

export type ResumeDeps = {
  enabled: () => boolean;
  metas: () => ChatMeta[];
  chat: (chat_id: string) => Promise<Chat | null>;
  plan_model: (chat_id: string) => Promise<ModelEntry | null>;
  usage: () => Promise<ClaudePlanUsage>;
  save: (chat_id: string, entry: AutoResume | null) => Promise<void>;
  launch: (chat_id: string, plan: boolean) => Promise<boolean>;
};

export type Resumer = {
  start: () => void;
  stop: () => void;
  poke: () => void;
  turn_ended: (chat_id: string, message_id: string) => Promise<void>;
  set: (chat_id: string, message_id: string, on: boolean) => Promise<void>;
  clear_all: () => Promise<void>;
};

const wake_ceiling_ms = 60_000;

const recheck_ms = 60_000;

const max_failed_checks = 10;

const iso = (ms: number) => new Date(ms).toISOString();

export const limited_message = (chat: Chat | null, message_id: string): AssistantMessage | null => {
  const last = chat?.messages.at(-1);
  if (last?.role !== "assistant" || last.id !== message_id || last.status !== "failed" || last.error?.kind !== "claude_limit" || manual_compaction_only(last)) {
    return null;
  }
  const prompt = chat?.messages.at(-2);
  return prompt?.role === "user" && prompt.origin === "scheduled" ? null : last;
};

export const blocked_until = (usage: ClaudePlanUsage, model: Pick<ModelEntry, "label">, now: number): number | null => {
  const blocking = usage.limits.filter((limit) => limit.used >= 100 && (limit.model === null || model.label.includes(limit.model)));
  if (!blocking.length) {
    return null;
  }
  return Math.max(now + recheck_ms, ...blocking.map((limit) => (limit.resets_at === null ? 0 : Date.parse(limit.resets_at))));
};

export const create_resumer = (deps: ResumeDeps): Resumer => {
  const working = new Set<string>();
  const failed_checks = new Map<string, number>();
  let running = false;
  let clears = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const entries = (): { chat_id: string; entry: AutoResume }[] => deps.metas().flatMap((meta) => (meta.auto_resume ? [{ chat_id: meta.id, entry: meta.auto_resume }] : []));

  const entry_of = (chat_id: string): AutoResume | null => entries().find((pending) => pending.chat_id === chat_id)?.entry ?? null;

  const schedule = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const times = entries().flatMap(({ chat_id, entry }) => (working.has(chat_id) ? [] : [Date.parse(entry.at)]));
    if (running && times.length) {
      timer = setTimeout(tick, Math.max(0, Math.min(Math.min(...times) - Date.now(), wake_ceiling_ms)));
    }
  };

  const next_check = async (chat_id: string, model: ModelEntry): Promise<number | null> => {
    try {
      const wait = blocked_until(await deps.usage(), model, Date.now());
      failed_checks.delete(chat_id);
      return wait;
    } catch (error) {
      const failed = (failed_checks.get(chat_id) ?? 0) + 1;
      console.warn(`[auto-resume] check ${failed} of ${max_failed_checks} of the Claude limit for chat ${chat_id} failed: ${error_text(error)}`);
      if (failed < max_failed_checks) {
        failed_checks.set(chat_id, failed);
        return Date.now() + recheck_ms;
      }
      failed_checks.delete(chat_id);
      return null;
    }
  };

  const resumable = async (chat_id: string, message_id: string) => {
    const chat = await deps.chat(chat_id);
    const message = chat?.archived ? null : limited_message(chat, message_id);
    const model = message ? await deps.plan_model(chat_id) : null;
    return message && model ? { message, model } : null;
  };

  const resume = async (chat_id: string, entry: AutoResume) => {
    const target = await resumable(chat_id, entry.message_id);
    if (!target) {
      await deps.save(chat_id, null);
      return;
    }
    const wait = await next_check(chat_id, target.model);
    if (!running || entry_of(chat_id)?.message_id !== entry.message_id) {
      return;
    }
    if (wait !== null) {
      await deps.save(chat_id, { message_id: entry.message_id, at: iso(wait) });
      return;
    }
    const latest = await resumable(chat_id, entry.message_id);
    if (!running || entry_of(chat_id)?.message_id !== entry.message_id) {
      return;
    }
    await deps.save(chat_id, null);
    if (!latest) {
      return;
    }
    const launched = await deps.launch(chat_id, latest.message.plan);
    console.info(`[auto-resume] ${launched ? "continued" : "did not continue"} chat ${chat_id} after the Claude limit reset${launched ? "" : ", a turn is already running in it"}`);
  };

  const run = async (chat_id: string, entry: AutoResume) => {
    working.add(chat_id);
    try {
      await resume(chat_id, entry);
    } catch (error) {
      console.error(`[auto-resume] continuing chat ${chat_id} after the Claude limit reset failed: ${error_text(error)}`);
      await deps.save(chat_id, null);
    } finally {
      working.delete(chat_id);
      schedule();
    }
  };

  const tick = () => {
    timer = null;
    const now = Date.now();
    for (const { chat_id, entry } of entries()) {
      if (!working.has(chat_id) && Date.parse(entry.at) <= now) {
        run(chat_id, entry).catch((error: unknown) => console.error(`[auto-resume] clearing the pending resume of chat ${chat_id} failed: ${error_text(error)}`));
      }
    }
    schedule();
  };

  const reset_time = async (chat_id: string, message: AssistantMessage, model: ModelEntry): Promise<number | null> => {
    const reported = Date.parse(message.error?.resets_at ?? "");
    if (reported > Date.now()) {
      return reported;
    }
    try {
      return blocked_until(await deps.usage(), model, Date.now());
    } catch (error) {
      console.warn(`[auto-resume] the reset time of the Claude limit in chat ${chat_id} is not known: ${error_text(error)}`);
      return null;
    }
  };

  const arm = async (chat_id: string, message_id: string): Promise<boolean> => {
    const clears_before = clears;
    const message = limited_message(await deps.chat(chat_id), message_id);
    const model = message ? await deps.plan_model(chat_id) : null;
    const at = message && model ? await reset_time(chat_id, message, model) : null;
    if (at === null || !limited_message(await deps.chat(chat_id), message_id)) {
      return false;
    }
    if (clears !== clears_before) {
      return true;
    }
    await deps.save(chat_id, { message_id, at: iso(at) });
    schedule();
    return true;
  };

  const drop_stale = async (chat_id: string) => {
    const entry = entry_of(chat_id);
    if (entry && !limited_message(await deps.chat(chat_id), entry.message_id)) {
      await deps.save(chat_id, null);
      schedule();
    }
  };

  return {
    start: () => {
      running = true;
      schedule();
    },
    stop: () => {
      running = false;
      schedule();
    },
    poke: schedule,
    turn_ended: async (chat_id, message_id) => {
      if (!deps.enabled() || !(await arm(chat_id, message_id))) {
        await drop_stale(chat_id);
      }
    },
    set: async (chat_id, message_id, on) => {
      if (!on) {
        await deps.save(chat_id, null);
        schedule();
        return;
      }
      if (!(await arm(chat_id, message_id))) {
        throw new Error("this chat cannot continue by itself: its last turn did not end at the Claude limit, or the reset time is not known");
      }
    },
    clear_all: async () => {
      clears += 1;
      for (const { chat_id } of entries()) {
        await deps.save(chat_id, null);
      }
      schedule();
    },
  };
};
