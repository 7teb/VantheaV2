import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, brotliCompressSync, brotliDecompress, constants as zlib_constants } from "node:zlib";
import type { AssistantMessage, AutoResume, Chat, ChatMeta, ChatSuggestion, ChatSummary, Message, MessageUsage, RoundReasoning, Step, StepAudio, StepImage, ToolStep } from "../../shared/chat.ts";
import { coerce_hook_runs } from "../../shared/hook-notes.ts";
import { flex_base, speed_tiers, type ModelChoice } from "../../shared/models.ts";
import type { ClaudeSessionRef } from "../claude/runtime.ts";
import { coerce_context_usage } from "../context/calibration.ts";
import { is_media_id } from "../media/files.ts";
import { coerce_reviews } from "../permissions/review-coerce.ts";
import { write_file_atomic } from "../storage/json-file.ts";
import { as_array, as_boolean, as_iso, as_number, as_record, as_string, error_code, is_record } from "../storage/coerce.ts";
import { parse_attachments } from "./attachment-coerce.ts";
import { coerce_questions_view, parse_question_states, stored_question_states } from "./question-coerce.ts";
import { chat_dirs, metas, refs, sorted_metas, type ChatBody } from "./state.ts";
import { parse_worktree } from "./worktree-coerce.ts";

const compress = promisify(brotliCompress);
const decompress = promisify(brotliDecompress);
const brotli_options = { params: { [zlib_constants.BROTLI_PARAM_QUALITY]: 4 } };

export const chat_id_pattern = /^[A-Za-z0-9_-]{1,64}$/;

const workspaces_prefix = "workspaces/";

export const shared_workspace = (meta: ChatMeta): string => (meta.project_path || meta.workspace ? meta.workspace : `${workspaces_prefix}${meta.id}`);

export const workspace_owner = (workspace: string): string | null => {
  const chat_id = workspace.startsWith(workspaces_prefix) ? workspace.slice(workspaces_prefix.length) : "";
  return chat_id_pattern.test(chat_id) ? chat_id : null;
};

const max_search_chars = 120_000;

export const chat_file = (chat_id: string) => path.join(chat_dirs().data_dir, `${chat_id}.vxc`);

export const search_file = (chat_id: string) => path.join(chat_dirs().search_dir, `${chat_id}.txt`);

const chat_json = (meta: ChatMeta, body: ChatBody) => JSON.stringify({ version: 1, ...meta, streaming: false, ...body, questions: stored_question_states(body.questions) });

export const encode_chat = (meta: ChatMeta, body: ChatBody): Promise<Buffer> => compress(Buffer.from(chat_json(meta, body), "utf8"), brotli_options);

export const encode_chat_sync = (meta: ChatMeta, body: ChatBody): Buffer => brotliCompressSync(Buffer.from(chat_json(meta, body), "utf8"), brotli_options);

const decode_chat = async (packed: Buffer): Promise<unknown> => JSON.parse((await decompress(packed)).toString("utf8"));

export const parse_choice = (value: unknown): ModelChoice | null => {
  const raw = as_record(value);
  const stored = as_string(raw.model).slice(0, 300);
  const flex_model = flex_base(stored);
  const model = flex_model ?? stored;
  const tier = flex_model ? "flex" : speed_tiers.find((entry) => entry === raw.tier);
  return model ? { model, effort: as_string(raw.effort).slice(0, 40), ...(raw.major === true ? { major: true } : {}), pro: as_boolean(raw.pro, false), ...(tier ? { tier } : {}) } : null;
};

const parse_auto_resume = (value: unknown): AutoResume | null => {
  const raw = as_record(value);
  const message_id = as_string(raw.message_id);
  const at = as_iso(raw.at, "");
  return message_id && at ? { message_id, at } : null;
};

const parse_suggestion = (value: unknown): ChatSuggestion | null => {
  const raw = as_record(value);
  const message_id = as_string(raw.message_id);
  const text = as_string(raw.text);
  return message_id && text.trim() ? { message_id, text } : null;
};

export const parse_meta = (value: unknown, fallback_time: string): ChatMeta | null => {
  const raw = as_record(value);
  const id = as_string(raw.id);
  if (!chat_id_pattern.test(id)) {
    return null;
  }
  const created_at = as_iso(raw.created_at, fallback_time);
  const worktree = parse_worktree(raw.worktree);
  const choice = parse_choice(raw.choice);
  const auto_resume = parse_auto_resume(raw.auto_resume);
  const suggestion = parse_suggestion(raw.suggestion);
  return {
    id,
    title: as_string(raw.title).slice(0, 200),
    project_path: as_string(raw.project_path),
    workspace: as_string(raw.workspace),
    ...(worktree ? { worktree } : {}),
    ...(choice ? { choice } : {}),
    ...(auto_resume ? { auto_resume } : {}),
    ...(suggestion ? { suggestion } : {}),
    pinned: as_boolean(raw.pinned, false),
    ...(as_boolean(raw.archived, false) ? { archived: true } : {}),
    created_at,
    updated_at: as_iso(raw.updated_at, created_at),
    message_count: Math.max(0, Math.floor(as_number(raw.message_count, 0))),
    streaming: false,
  };
};

const is_message = (value: unknown): value is Message =>
  is_record(value) &&
  typeof value.id === "string" &&
  ((value.role === "user" && Array.isArray(value.attachments)) || (value.role === "assistant" && Array.isArray(value.steps)));

const parse_round_reasoning = (value: unknown): RoundReasoning[] => {
  const raw = as_record(value);
  return typeof raw.round === "number" && Array.isArray(raw.details) ? [{ round: raw.round, details: raw.details }] : [];
};

const parse_step_images = (step: ToolStep): ToolStep => {
  if (!("images" in step)) {
    return step;
  }
  const { images, ...rest } = step;
  const valid = as_array(images).flatMap((entry): StepImage[] => {
    const raw = as_record(entry);
    return is_media_id(raw.id) && typeof raw.label === "string" ? [{ id: raw.id, label: raw.label }] : [];
  });
  return valid.length ? { ...rest, images: valid } : rest;
};

const parse_step_audio = (step: ToolStep): ToolStep => {
  if (!("audio" in step)) {
    return step;
  }
  const { audio, ...rest } = step;
  const valid = as_array(audio).flatMap((entry): StepAudio[] => {
    const raw = as_record(entry);
    const seconds = typeof raw.seconds === "number" && Number.isFinite(raw.seconds) && raw.seconds > 0 ? raw.seconds : null;
    return is_media_id(raw.id) && typeof raw.label === "string" ? [{ id: raw.id, label: raw.label, seconds }] : [];
  });
  return valid.length ? { ...rest, audio: valid } : rest;
};

const parse_step_hooks = (step: ToolStep): ToolStep => {
  if (!("hooks" in step)) {
    return step;
  }
  const { hooks, ...rest } = step;
  const valid = coerce_hook_runs(hooks);
  return valid.length ? { ...rest, hooks: valid } : rest;
};

const parse_step = (step: Step, chat_id: string): Step => {
  if (is_record(step) && step.kind === "steer" && step.attachments !== undefined) {
    return { ...step, attachments: parse_attachments(step.attachments, chat_id) };
  }
  if (!is_record(step) || step.kind !== "tool") {
    return step;
  }
  const call_id = as_string(step.call_id);
  const imaged = parse_step_hooks(parse_step_audio(parse_step_images(step)));
  const viewed = is_record(imaged.view) && imaged.view.kind === "questions" ? { ...imaged, view: coerce_questions_view(imaged.view, chat_id, call_id) } : imaged;
  if (!("reviews" in viewed)) {
    return viewed;
  }
  const { reviews, ...rest } = viewed;
  const coerced = coerce_reviews(reviews, chat_id, call_id);
  return coerced.length ? { ...rest, reviews: coerced } : rest;
};

const usage_count = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

const optional_count = (value: unknown): number => (usage_count(value) ? value : 0);

const coerce_message_usage = (value: unknown): MessageUsage | null =>
  is_record(value) && usage_count(value.prompt_tokens) && usage_count(value.completion_tokens) && usage_count(value.reasoning_tokens) && usage_count(value.rounds)
    ? {
        prompt_tokens: value.prompt_tokens,
        completion_tokens: value.completion_tokens,
        reasoning_tokens: value.reasoning_tokens,
        cached_tokens: optional_count(value.cached_tokens),
        cache_write_tokens: optional_count(value.cache_write_tokens),
        rounds: value.rounds,
      }
    : null;

const parse_assistant = (message: AssistantMessage, chat_id: string): AssistantMessage => {
  const { usage: stored_usage, ...rest } = message;
  const usage = coerce_message_usage(stored_usage);
  return {
    ...rest,
    steps: message.steps.map((step) => parse_step(step, chat_id)),
    reasoning_details: as_array(as_record(message).reasoning_details).flatMap(parse_round_reasoning),
    context: coerce_context_usage(message.context),
    ...(usage ? { usage } : {}),
  };
};

const parse_message = (message: Message, chat_id: string): Message =>
  message.role === "assistant" ? parse_assistant(message, chat_id) : { ...message, attachments: parse_attachments(message.attachments, chat_id) };

const parse_summary = (value: unknown): ChatSummary | null => {
  const raw = as_record(value);
  const text = as_string(raw.text);
  const through = as_string(raw.through_message_id);
  if (!text || !through) {
    return null;
  }
  const round = raw.through_round;
  const facts = as_string(raw.facts);
  return {
    text,
    through_message_id: through,
    ...(typeof round === "number" && Number.isInteger(round) && round >= -1 ? { through_round: round } : {}),
    ...(facts ? { facts } : {}),
  };
};

export const parse_claude_session = (value: unknown): ClaudeSessionRef | null => {
  const raw = as_record(value);
  const session_id = as_string(raw.session_id);
  const cwd = as_string(raw.cwd);
  const through_message_id = as_string(raw.through_message_id);
  if (!session_id || !cwd || !through_message_id) {
    return null;
  }
  const unread = as_record(raw.unread);
  const turn_id = as_string(unread.turn_id);
  const texts = as_array(unread.texts).filter((text) => typeof text === "string");
  return { session_id, cwd, through_message_id, ...(turn_id ? { unread: { turn_id, texts } } : {}) };
};

export const parse_body = (value: unknown, chat_id: string): ChatBody | null => {
  const raw = as_record(value);
  if (!Array.isArray(raw.messages)) {
    return null;
  }
  const claude_session = parse_claude_session(raw.claude_session);
  return {
    summary: parse_summary(raw.summary),
    messages: raw.messages.filter(is_message).map((message) => parse_message(message, chat_id)),
    questions: parse_question_states(raw.questions, chat_id),
    ...(claude_session ? { claude_session } : {}),
  };
};

export const read_chat_file = async (chat_id: string): Promise<{ meta: ChatMeta; body: ChatBody } | null> => {
  let packed: Buffer;
  try {
    packed = await fs.readFile(chat_file(chat_id));
  } catch (error) {
    if (error_code(error) === "ENOENT") {
      console.error(`[chats] chat file for ${chat_id} is missing`);
      return null;
    }
    throw error;
  }
  const value = await decode_chat(packed);
  const meta = parse_meta(value, new Date().toISOString());
  const body = parse_body(value, chat_id);
  if (!meta || !body || meta.id !== chat_id) {
    console.error(`[chats] chat file for ${chat_id} does not hold a valid chat`);
    return null;
  }
  return { meta, body };
};

const has_user_steer = (message: Message): boolean => message.role === "assistant" && message.steps.some((step) => step.kind === "steer" && step.steer_id !== undefined);

export const open_chat_file = async (chat_id: string): Promise<{ meta: ChatMeta; body: ChatBody } | null> => {
  const stored = await read_chat_file(chat_id);
  if (!stored?.body.messages.some(has_user_steer)) {
    return stored;
  }
  try {
    const text = search_text(stored.body.messages);
    if (text !== (await read_search_text(chat_id))) {
      await write_file_atomic(search_file(chat_id), text);
    }
  } catch (error) {
    console.error(`[chats] refreshing the search text of chat ${chat_id} failed:`, error);
  }
  return stored;
};

export const compose_chat = (meta: ChatMeta, body: ChatBody): Chat => ({ ...meta, summary: body.summary, messages: body.messages, questions: body.questions });

export const search_text = (messages: Message[]): string => {
  const parts: string[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      parts.push(message.text);
      continue;
    }
    for (const step of message.steps) {
      if (step.kind === "text" || (step.kind === "steer" && step.steer_id)) {
        parts.push(step.text);
      }
    }
  }
  return parts.join("\n").slice(0, max_search_chars);
};

export const read_search_text = async (chat_id: string): Promise<string> => {
  try {
    return await fs.readFile(search_file(chat_id), "utf8");
  } catch (error) {
    if (error_code(error) === "ENOENT") {
      return "";
    }
    console.error(`[chats] reading search text of ${chat_id} failed:`, error);
    return "";
  }
};

export const serialize_index = (clean: boolean) => ({
  version: 1,
  saved_at: new Date().toISOString(),
  clean,
  chats: sorted_metas().map((meta) => ({ ...meta, streaming: false })),
  refs: Object.fromEntries(refs),
});

export const load_index = (value: unknown): { clean: boolean } => {
  const raw = as_record(value);
  const now = new Date().toISOString();
  let dropped = 0;
  for (const entry of Array.isArray(raw.chats) ? raw.chats : []) {
    const meta = parse_meta(entry, now);
    if (!meta) {
      dropped += 1;
      continue;
    }
    metas.set(meta.id, meta);
  }
  for (const [id, count] of Object.entries(as_record(raw.refs))) {
    const value = Math.floor(as_number(count, 0));
    if (value > 0 && is_media_id(id)) {
      refs.set(id, value);
    }
  }
  if (dropped) {
    console.error(`[chats] dropped ${dropped} invalid entries from the chat index`);
  }
  return { clean: raw.clean === true };
};

export const delete_chat_file = (chat_id: string) => fs.rm(chat_file(chat_id), { force: true });

export const delete_search_file = (chat_id: string) => fs.rm(search_file(chat_id), { force: true });
