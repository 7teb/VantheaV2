import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatMeta } from "../../../shared/chat.ts";
import type { WorktreeTarget } from "../../../shared/ipc/worktrees.ts";
import type { ConfirmActions } from "../../components/Dialog.tsx";
import { SkeletonLines } from "../../components/Skeleton.tsx";
import { use_t } from "../../i18n/index.ts";
import { chats_store } from "../../state/chats.ts";
import { use_store } from "../../state/use-store.ts";
import { load_work, work_key, type WorkLoad } from "../../state/worktree.ts";
import { meta_work, target_has_worktree, warning_lines, type WarningLine } from "./worktree-warning.ts";
import "./WorktreeWarning.css";

type WarningProps = { target: WorktreeTarget; open?: boolean; children?: ConfirmActions };

export const WorktreeWarning = ({ target, open = true, children }: WarningProps) => {
  const chats = use_store(chats_store, (state) => state);
  const relevant = chats.status !== "ready" || target_has_worktree(chats.list, target);
  const owners = relevant ? JSON.stringify(chats.list.flatMap((chat) => chat.worktree ? [[chat.id, chat.project_path, chat.worktree.path]] : [])) : null;
  const key = work_key(target);
  const request = useMemo(() => ({ target }), [open, key, owners]);
  const [result, set_result] = useState<{ request: typeof request; load: WorkLoad } | null>(null);

  useEffect(() => {
    if (!open || !relevant) return;
    let active = true;
    void load_work(request.target).then((load) => {
      if (active) set_result({ request, load });
    });
    return () => {
      active = false;
    };
  }, [open, relevant, request]);

  const shown_request = useRef(request);
  shown_request.current = request;

  const load = !open || result?.request === request ? result?.load : undefined;

  const unchanged = async (): Promise<boolean> => {
    const next = await load_work(request.target);
    if (shown_request.current !== request) return false;
    set_result({ request, load: next });
    return JSON.stringify(next) === JSON.stringify(load);
  };

  return (
    <>
      {relevant && <WorktreeLines chats={chats.list} target={target} load={load} />}
      {children?.(relevant && !load, relevant ? unchanged : undefined)}
    </>
  );
};

const WorktreeLines = ({ chats, target, load }: { chats: ChatMeta[]; target: WorktreeTarget; load?: WorkLoad }) => {
  const t = use_t();
  if (!load) {
    return (
      <div className="worktree-warning" aria-busy="true">
        <SkeletonLines widths={[84]} height={12} />
      </div>
    );
  }
  const lines: WarningLine[] =
    load.status === "ready" ? warning_lines(t, target, load.work) : [...warning_lines(t, target, meta_work(chats, target)), { text: t("worktree.work_unknown"), tone: "warning" }];
  if (lines.length === 0) {
    return null;
  }
  return (
    <div className="worktree-warning">
      {lines.map((line) => (
        <p key={line.text} className="worktree-warning-line" data-tone={line.tone}>
          {line.text}
        </p>
      ))}
    </div>
  );
};
