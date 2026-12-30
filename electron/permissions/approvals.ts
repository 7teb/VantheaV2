import type { ApprovalDecision, PendingApprovalRequest } from "../../shared/approval.ts";
import { error_text } from "../storage/coerce.ts";

export type PendingApproval = { key: string; call_id: string; request: PendingApprovalRequest };

type Pending = {
  chat_id: string;
  queue: string | undefined;
  call_id: string;
  request: PendingApprovalRequest;
  resolve: (decision: ApprovalDecision) => void;
  detach: () => void;
  hold: () => void;
  start: () => void;
};

export type WaitRequest = PendingApproval & {
  chat_id: string;
  signal: AbortSignal;
  on_update?: (request: PendingApprovalRequest) => void;
  reject_feedback?: string;
  queue?: string;
};

type ApprovalListener = (chat_id: string, key: string) => void;

const registry = new Map<string, Map<string, Pending>>();
const listeners = new Set<ApprovalListener>();

export const on_approval_changed = (listener: ApprovalListener): void => {
  listeners.add(listener);
};

const changed = (chat_id: string, key: string) => {
  for (const listener of listeners) {
    try {
      listener(chat_id, key);
    } catch (error) {
      console.error(`[approvals] publishing the approvals of chat ${chat_id} failed: ${error_text(error)}`);
    }
  }
};

const deadline_passed = (request: PendingApprovalRequest, now: number) =>
  request.expires_at !== undefined && request.expires_at <= now;

const denied = (feedback = ""): ApprovalDecision => ({ approved: false, grant: "once", feedback });

const unanswered: ApprovalDecision = { approved: false, grant: "once", feedback: "", expired: true };

const key_map = (key: string): Map<string, Pending> => {
  const existing = registry.get(key);
  if (existing) {
    return existing;
  }
  const created = new Map<string, Pending>();
  registry.set(key, created);
  return created;
};

const fronts = new Map<string, string>();

const queued = (queue: string): Pending[] => [...registry.values()].flatMap((requests) => [...requests.values()]).filter((pending) => pending.queue === queue);

const start_front = (queue: string) => {
  const waiting = queued(queue);
  if (waiting.some((pending) => pending.request.request_id === fronts.get(queue))) {
    return;
  }
  const [next] = waiting;
  if (!next) {
    fronts.delete(queue);
    return;
  }
  fronts.set(queue, next.request.request_id);
  next.start();
};

const settle = (key: string, request_id: string, decision: ApprovalDecision): boolean => {
  const requests = registry.get(key);
  const pending = requests?.get(request_id);
  if (!requests || !pending) {
    return false;
  }
  requests.delete(request_id);
  if (!requests.size) {
    registry.delete(key);
  }
  pending.detach();
  pending.resolve(decision);
  changed(pending.chat_id, key);
  if (pending.queue !== undefined) {
    start_front(pending.queue);
  }
  return true;
};

const pending_before_deadline = (key: string, request_id: string) => {
  const pending = registry.get(key)?.get(request_id);
  if (pending && deadline_passed(pending.request, Date.now())) {
    settle(key, request_id, unanswered);
    return undefined;
  }
  return pending;
};

export const resolve_decision = (key: string, request_id: string, decision: ApprovalDecision): boolean =>
  pending_before_deadline(key, request_id) !== undefined && settle(key, request_id, decision);

export const hold_decision = (key: string, request_id: string): boolean => {
  const pending = pending_before_deadline(key, request_id);
  if (!pending) {
    return false;
  }
  pending.hold();
  return true;
};

export const wait_for_decision = ({ key, chat_id, call_id, request, signal, on_update, reject_feedback, queue }: WaitRequest): Promise<ApprovalDecision> =>
  new Promise<ApprovalDecision>((resolve) => {
    if (signal.aborted) {
      resolve(denied());
      return;
    }
    if (reject_feedback !== undefined) {
      resolve(denied(reject_feedback));
      return;
    }
    if (deadline_passed(request, Date.now())) {
      resolve(unanswered);
      return;
    }
    const { request_id } = request;
    const on_abort = () => settle(key, request_id, denied());
    const { expires_at: skip_at, ...open_ended } = request;
    const skip_ms = skip_at === undefined ? null : Math.max(0, skip_at - Date.now());
    let held = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const start_timer = (ms: number) => {
      timer = setTimeout(() => settle(key, request_id, unanswered), ms);
    };
    const stop_timer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const detach = () => {
      stop_timer();
      signal.removeEventListener("abort", on_abort);
    };
    const show = (next: PendingApprovalRequest) => {
      pending.request = next;
      on_update?.(next);
      changed(chat_id, key);
    };
    const pending: Pending = {
      chat_id,
      queue,
      call_id,
      request,
      resolve,
      detach,
      hold: () => {
        held = true;
        if (timer) {
          stop_timer();
          show(open_ended);
        }
      },
      start: () => {
        if (held || timer || skip_ms === null) {
          return;
        }
        start_timer(skip_ms);
        show({ ...request, expires_at: Date.now() + skip_ms });
      },
    };
    const waits = queue !== undefined && queued(queue).length > 0;
    key_map(key).set(request_id, pending);
    signal.addEventListener("abort", on_abort, { once: true });
    if (waits && skip_ms !== null) {
      show(open_ended);
      return;
    }
    if (skip_ms !== null) {
      start_timer(skip_ms);
    }
    if (queue !== undefined && !waits) {
      fronts.set(queue, request_id);
    }
    changed(chat_id, key);
  });

export const pending_approvals = (chat_id: string): PendingApproval[] => {
  const now = Date.now();
  const pending: PendingApproval[] = [];
  for (const [key, requests] of registry) {
    for (const { chat_id: owner, call_id, request } of requests.values()) {
      if (owner === chat_id && !deadline_passed(request, now)) {
        pending.push({ key, call_id, request });
      }
    }
  }
  return pending;
};

export const cancel_chat = (key: string): void => {
  const requests = registry.get(key);
  if (!requests) {
    return;
  }
  for (const request_id of requests.keys()) {
    settle(key, request_id, denied());
  }
};
