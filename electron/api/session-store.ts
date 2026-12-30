import type { ApprovalPolicy, SessionOptions } from "../../shared/api/contract.ts";
import { permission_modes } from "../../shared/chat.ts";
import { parse_choice } from "../chats/files.ts";
import { as_record, error_text } from "../storage/coerce.ts";
import { keep_corrupt, read_json, write_json } from "../storage/json-file.ts";
import type { RunOptions } from "../turn/run-options.ts";

export const approval_policies: readonly ApprovalPolicy[] = ["reject", "client"];

type StoredSession = { options?: SessionOptions; run?: RunOptions };

const sessions = new Map<string, StoredSession>();

let data_file: string | null = null;

let saving: Promise<void> = Promise.resolve();

const save = (): Promise<void> => {
  const file = data_file;
  if (file) {
    saving = write_json(file, { version: 1, sessions: Object.fromEntries(sessions) }).catch((error: unknown) =>
      console.error(`[api] saving the session options to ${file} failed: ${error_text(error)}`),
    );
  }
  return saving;
};

export const session_options_saved = (): Promise<void> => saving;

const parse_options = (value: unknown): SessionOptions => {
  const raw = as_record(value);
  const mode = permission_modes.find((entry) => entry === raw.mode);
  const approvals = approval_policies.find((entry) => entry === raw.approvals);
  return {
    ...(typeof raw.model === "string" ? { model: raw.model } : {}),
    ...(typeof raw.effort === "string" ? { effort: raw.effort } : {}),
    ...(mode ? { mode } : {}),
    ...(approvals ? { approvals } : {}),
  };
};

const parse_run = (value: unknown): RunOptions | null => {
  const { mode, approvals } = parse_options(value);
  const choice = parse_choice(as_record(value).choice);
  return mode && approvals && choice ? { mode, choice, approvals } : null;
};

export const session_options = (chat_id: string): SessionOptions => sessions.get(chat_id)?.options ?? {};

export const remember_session_options = (chat_id: string, options: SessionOptions): Promise<void> => {
  sessions.set(chat_id, { ...sessions.get(chat_id), options });
  return save();
};

export const remember_run_options = (chat_id: string, run: RunOptions | null): Promise<void> => {
  const { options } = sessions.get(chat_id) ?? {};
  if (!run && !options) {
    return forget_session_options(chat_id);
  }
  sessions.set(chat_id, { ...(options ? { options } : {}), ...(run ? { run } : {}) });
  return save();
};

export const forget_session_options = (chat_id: string): Promise<void> => (sessions.delete(chat_id) ? save() : saving);

export const load_session_options = async (file: string, known: (chat_id: string) => boolean): Promise<[chat_id: string, run: RunOptions][]> => {
  data_file = file;
  sessions.clear();
  const stored = await read_json(file);
  if (stored.status === "corrupt") {
    console.error(`[api] ${file} is not valid JSON (${stored.error}), keeping a copy at ${await keep_corrupt(file)} and starting without the stored session options`);
  }
  const entries = stored.status === "ok" ? Object.entries(as_record(as_record(stored.value).sessions)) : [];
  const runs: [string, RunOptions][] = [];
  for (const [chat_id, value] of entries) {
    if (!known(chat_id)) {
      continue;
    }
    const raw = as_record(value);
    const run = parse_run(raw.run);
    sessions.set(chat_id, { options: parse_options(raw.options), ...(run ? { run } : {}) });
    if (run) {
      runs.push([chat_id, run]);
    }
  }
  return runs;
};
