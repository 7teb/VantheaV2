import type { CompactResult } from "../../shared/ipc/chats.ts";
import { attachment_limits } from "../../shared/ipc/media.ts";
import type { ModelChoice } from "../../shared/models.ts";
import { api } from "../api/bridge.ts";
import { error_text } from "../api/error-text.ts";
import { random_id } from "../api/random-id.ts";
import { t } from "../i18n/index.ts";
import { chat_busy } from "./chat-busy.ts";
import type { ActionResult } from "./chat-actions.ts";
import { create_chat } from "./chat-create.ts";
import {
  acknowledge_steer,
  clear_after_compaction,
  dequeue,
  fail_steering,
  draft_key,
  draft_of,
  draft_sendable,
  empty_composer,
  enqueue,
  mark_after_compaction,
  move_draft,
  patch_draft,
  queue_of,
  queued_to_draft,
  remove_chip,
  remove_queued,
  release_steers,
  restore_draft,
  set_error,
  set_flag,
  set_steering,
  take_draft,
  toggle_chip,
  type ComposerState,
  type DraftChip,
  type OutgoingMessage,
} from "./chat-drafts.ts";
import { entry_planning, last_assistant } from "./chat-view-reduce.ts";
import { chats_store } from "./chats.ts";
import { chat_view_store, compact_chat_now, on_steer_taken, on_turn_end } from "./chat-view.ts";
import { discard_ids, revoke_previews } from "./composer-uploads.ts";
import { create_store } from "./create-store.ts";
import { choice_for } from "./model-choice.ts";
import { without } from "./record.ts";
import { settings_store } from "./settings.ts";
import { worktree_choice } from "./worktree.ts";

export { attach_files, discard_upload } from "./composer-uploads.ts";

export const composer_store = create_store<ComposerState>(empty_composer);

const drain_after_send = new Set<string>();
const drain_when_idle = new Set<string>();

export const set_sending = (key: string, sending: boolean) =>
  composer_store.update((state) => ({ ...state, sending: set_flag(state.sending, key, sending) }));

export const set_draft_text = (key: string, text: string) => composer_store.update((state) => patch_draft(state, key, { text }));

export const toggle_plan = (key: string) => composer_store.update((state) => patch_draft(state, key, { plan: !draft_of(state, key).plan }));

export const dismiss_error = (key: string) => composer_store.update((state) => set_error(state, key, ""));

export const set_composer_error = (key: string, error: string) => composer_store.update((state) => set_error(state, key, error));

export const toggle_draft_chip = (key: string, chip: DraftChip) => composer_store.update((state) => toggle_chip(state, key, chip));

export const remove_draft_chip = (key: string, chip: DraftChip) => composer_store.update((state) => remove_chip(state, key, chip));

export const carry_new_draft = (from: string, to: string) => {
  const current = composer_store.get();
  const target = draft_of(current, to);
  if (target.text !== "" || target.uploads.length > 0 || target.chips.length > 0) {
    return;
  }
  composer_store.set(move_draft(current, from, to));
};

const send_now = async (chat_id: string, message: OutgoingMessage, restore = true, sent_with?: ModelChoice) => {
  const settings = settings_store.get();
  const choice = choice_for(chat_id, sent_with);
  if (!settings || !choice) {
    composer_store.update((state) => set_error(restore ? restore_draft(state, chat_id, message) : state, chat_id, t("composer.settings_missing")));
    return false;
  }
  set_sending(chat_id, true);
  let accepted = false;
  try {
    await api.invoke("turn:send", {
      chat_id,
      text: message.text,
      attachment_ids: message.attachments.map((attachment) => attachment.id),
      model: choice.model,
      effort: choice.effort,
      ...(choice.major ? { major: true } : {}),
      pro: choice.pro,
      ...(choice.tier ? { tier: choice.tier } : {}),
      mode: settings.mode,
      plan: message.plan,
      origin: "user",
    });
    accepted = true;
    return true;
  } catch (error) {
    console.error(`[composer] turn:send failed for chat ${chat_id}`, error);
    composer_store.update((state) => set_error(restore ? restore_draft(state, chat_id, message) : state, chat_id, error_text(error)));
    return false;
  } finally {
    set_sending(chat_id, false);
    if (drain_after_send.delete(chat_id) && accepted) {
      send_next(chat_id);
    }
  }
};

const dispatch = async (chat_id: string, message: OutgoingMessage, restore = true) => {
  const current = composer_store.get();
  if (current.compacting[chat_id]) {
    composer_store.update((state) => enqueue(state, chat_id, { ...message, id: random_id(), steering: false, after_compaction: true }));
    return true;
  }
  if (chat_busy(chat_id) || current.sending[chat_id]) {
    composer_store.update((state) => enqueue(state, chat_id, { ...message, id: random_id(), steering: false }));
    return true;
  }
  return send_now(chat_id, message, restore);
};

const take_message = (key: string): OutgoingMessage | null => {
  const current = composer_store.get();
  const draft = draft_of(current, key);
  if (!draft_sendable(draft)) {
    return null;
  }
  const taken = take_draft(current, key);
  revoke_previews(draft.uploads);
  composer_store.set(set_error(taken.state, key, ""));
  return taken.message;
};

export const submit = async (chat_id: string | null, project_path: string) => {
  const key = draft_key(chat_id, project_path);
  if (chat_id === null && composer_store.get().sending[key]) {
    return;
  }
  const message = take_message(key);
  if (!message) {
    return;
  }
  if (chat_id !== null) {
    await dispatch(chat_id, message);
    return;
  }
  const choice = choice_for(null) ?? undefined;
  const target = await create_chat(project_path, key, message, worktree_choice(key));
  if (target !== null) {
    await send_now(target, message, true, choice);
  }
};

export const queue_draft = async (chat_id: string) => {
  const message = take_message(chat_id);
  if (message) {
    await dispatch(chat_id, message);
  }
};

export const send_plan_feedback = async (chat_id: string, text: string): Promise<ActionResult> => {
  composer_store.update((state) => set_error(state, chat_id, ""));
  const accepted = await dispatch(chat_id, { text, attachments: [], plan: true }, false);
  return accepted ? { ok: true } : { ok: false, error: composer_store.get().errors[chat_id] ?? t("composer.settings_missing") };
};

export const send_queued = async (chat_id: string, id: string) => {
  const entry = queue_of(composer_store.get(), chat_id).find((item) => item.id === id);
  if (!entry || entry.steering || entry.after_compaction) {
    return;
  }
  if (composer_store.get().compacting[chat_id]) {
    composer_store.update((state) => mark_after_compaction(state, chat_id, id));
    return;
  }
  if (chat_busy(chat_id) || composer_store.get().sending[chat_id]) {
    return;
  }
  composer_store.update((state) => remove_queued(state, chat_id, id));
  await send_now(chat_id, entry);
};

export const steer_queued = async (chat_id: string, id: string) => {
  const entry = queue_of(composer_store.get(), chat_id).find((item) => item.id === id);
  if (!entry || entry.steering || entry.after_compaction) {
    return;
  }
  if (composer_store.get().compacting[chat_id]) {
    composer_store.update((state) => mark_after_compaction(state, chat_id, id));
    return;
  }
  if (entry.plan && !entry_planning(chat_view_store.get().entries[chat_id])) {
    return;
  }
  const steer_id = random_id();
  const chat = chat_view_store.get().entries[chat_id]?.chat;
  const turn_id = chat ? last_assistant(chat)?.id : undefined;
  composer_store.update((state) => set_steering(state, chat_id, id, true, steer_id, turn_id));
  try {
    const accepted_turn = await api.invoke("turn:steer", chat_id, entry.text, entry.attachments.map((attachment) => attachment.id), steer_id);
    composer_store.update((state) => {
      const pending = queue_of(state, chat_id).find((item) => item.id === id && item.steer_id === steer_id);
      if (!pending?.steering) {
        return state;
      }
      return accepted_turn ? set_steering(state, chat_id, id, true, steer_id, accepted_turn) : fail_steering(state, chat_id, id);
    });
  } catch (error) {
    console.error(`[composer] turn:steer failed for chat ${chat_id}`, error);
    composer_store.update((state) => {
      const pending = queue_of(state, chat_id).find((item) => item.id === id && item.steer_id === steer_id);
      return pending ? set_error(fail_steering(state, chat_id, id), chat_id, error_text(error)) : state;
    });
  }
};

export const steer_draft = async (chat_id: string) => {
  if (!chat_busy(chat_id) || composer_store.get().compacting[chat_id]) {
    return;
  }
  const message = take_message(chat_id);
  if (!message) {
    return;
  }
  const id = random_id();
  composer_store.update((state) => enqueue(state, chat_id, { ...message, id, steering: false }));
  await steer_queued(chat_id, id);
};

export const discard_queued = (chat_id: string, id: string) => {
  const entry = queue_of(composer_store.get(), chat_id).find((item) => item.id === id);
  composer_store.update((state) => remove_queued(state, chat_id, id));
  discard_ids(entry?.attachments.map((attachment) => attachment.id) ?? []);
};

export const edit_queued = (chat_id: string, id: string) =>
  composer_store.update((state) => {
    const attached = queue_of(state, chat_id).find((item) => item.id === id)?.attachments.length ?? 0;
    if (attached > 0 && attached + draft_of(state, chat_id).uploads.length > attachment_limits.max_files) {
      return set_error(state, chat_id, t("composer.max_files", { n: attachment_limits.max_files }));
    }
    return queued_to_draft(state, chat_id, id);
  });

export const stop_turn = async (chat_id: string) => {
  const chat = chat_view_store.get().entries[chat_id]?.chat;
  const message_id = chat ? last_assistant(chat)?.id : undefined;
  try {
    await api.invoke("turn:stop", chat_id);
    composer_store.update((state) => release_steers(state, chat_id, message_id));
  } catch (error) {
    console.error(`[composer] turn:stop failed for chat ${chat_id}`, error);
    composer_store.update((state) => set_error(state, chat_id, error_text(error)));
  }
};

const send_next = (chat_id: string) => {
  const current = composer_store.get();
  if (current.sending[chat_id] || current.compacting[chat_id]) {
    return;
  }
  if (chat_busy(chat_id)) {
    if (chat_view_store.get().entries[chat_id]?.status !== "ready") {
      drain_when_idle.add(chat_id);
    }
    return;
  }
  const { state, next } = dequeue(current, chat_id);
  if (!next) {
    return;
  }
  composer_store.set(state);
  void send_now(chat_id, next);
};

const drain_idle = () => {
  for (const chat_id of [...drain_when_idle]) {
    if (!chat_busy(chat_id)) {
      drain_when_idle.delete(chat_id);
      send_next(chat_id);
    }
  }
};

const release_after_compaction = async (chat_id: string, status: CompactResult["status"]) => {
  const first = queue_of(composer_store.get(), chat_id).find((entry) => entry.after_compaction);
  composer_store.update((state) => clear_after_compaction(state, chat_id));
  if (status === "busy") {
    return;
  }
  if (!first) {
    if (status === "done") {
      send_next(chat_id);
    }
    return;
  }
  composer_store.update((state) => remove_queued(state, chat_id, first.id));
  await send_now(chat_id, first);
};

export const compact_now = async (chat_id: string): Promise<CompactResult["status"]> => {
  composer_store.update((state) => ({ ...state, compacting: set_flag(state.compacting, chat_id, true) }));
  const status = await compact_chat_now(chat_id);
  composer_store.update((state) => ({ ...state, compacting: set_flag(state.compacting, chat_id, false) }));
  void release_after_compaction(chat_id, status);
  return status;
};

const forget_chat = (chat_id: string) => {
  const state = composer_store.get();
  const { uploads } = draft_of(state, chat_id);
  const queued = queue_of(state, chat_id);
  drain_after_send.delete(chat_id);
  drain_when_idle.delete(chat_id);
  composer_store.set({
    drafts: without(state.drafts, chat_id),
    queues: without(state.queues, chat_id),
    sending: without(state.sending, chat_id),
    compacting: without(state.compacting, chat_id),
    errors: without(state.errors, chat_id),
  });
  revoke_previews(uploads);
  discard_ids(uploads.flatMap((upload) => (upload.attachment ? [upload.attachment.id] : [])));
  for (const message of queued) {
    discard_ids(message.attachments.map((attachment) => attachment.id));
  }
};

export const init_composer = (): (() => void) => {
  const stop_removed = api.on("chats:removed", ({ chat_id }) => forget_chat(chat_id));
  const stop_steers = on_steer_taken((chat_id, steer_id) => {
    composer_store.update((state) => acknowledge_steer(state, chat_id, steer_id));
  });
  const stop_ends = on_turn_end((chat_id, status, message_id) => {
    drain_when_idle.delete(chat_id);
    composer_store.update((state) => release_steers(state, chat_id, message_id));
    if (status === "done") {
      if (composer_store.get().sending[chat_id]) {
        drain_after_send.add(chat_id);
      } else {
        send_next(chat_id);
      }
    }
  });
  const stop_idle = [chats_store.subscribe(drain_idle), chat_view_store.subscribe(drain_idle)];
  return () => {
    stop_removed();
    stop_steers();
    stop_ends();
    stop_idle.forEach((stop) => stop());
  };
};
