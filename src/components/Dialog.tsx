import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button.tsx";
import { class_names } from "./class-names.ts";
import { focusable_within, trap_tab, use_focus_return, use_layer, use_presence } from "./use-layer.ts";
import "./Dialog.css";

type DialogProps = {
  open: boolean;
  on_close: () => void;
  label: string;
  className?: string;
  backdrop_className?: string;
  initial_focus?: "first" | "panel" | RefObject<HTMLElement | null>;
  children: ReactNode;
};

const initial_focus_target = (node: HTMLElement, initial_focus: DialogProps["initial_focus"]) => {
  if (typeof initial_focus === "object") {
    return initial_focus.current ?? node;
  }
  if (initial_focus === "first") {
    return focusable_within(node)[0] ?? node;
  }
  return node;
};

export const Dialog = ({ open, on_close, label, className, backdrop_className, initial_focus = "first", children }: DialogProps) => {
  const presence = use_presence(open);
  const panel = useRef<HTMLDivElement>(null);
  use_layer(open, on_close);
  use_focus_return(open);

  useEffect(() => {
    const node = panel.current;
    if (!open || !node) {
      return;
    }
    const target = initial_focus_target(node, initial_focus);
    target.focus({ preventScroll: true });
  }, [open, initial_focus, presence.mounted]);

  if (!presence.mounted) {
    return null;
  }

  return createPortal(
    <div
      className={class_names("dialog-backdrop", backdrop_className)}
      data-state={presence.state}
      onAnimationEnd={presence.on_animation_end}
      onPointerDown={(event) => {
        if (open && event.target === event.currentTarget) {
          on_close();
        }
      }}
    >
      <div
        ref={panel}
        className={class_names("dialog-panel", "raised-surface", className)}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(event) => trap_tab(event.currentTarget, event)}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
};

export type ConfirmActions = (disabled: boolean, check?: () => Promise<boolean>) => ReactNode;

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  detail?: string;
  confirm_label: string;
  cancel_label: string;
  danger?: boolean;
  on_confirm: () => void;
  on_close: () => void;
  children?: ReactNode | ((actions: ConfirmActions) => ReactNode);
};

export const ConfirmDialog = ({ open, title, detail, confirm_label, cancel_label, danger = false, on_confirm, on_close, children }: ConfirmDialogProps) => {
  const [checking, set_checking] = useState(false);
  const attempt = useRef<symbol | null>(null);

  useEffect(() => {
    if (open) return;
    attempt.current = null;
    set_checking(false);
  }, [open]);

  const confirm = () => {
    on_close();
    on_confirm();
  };

  const confirm_checked = async (check: () => Promise<boolean>) => {
    if (attempt.current) return;
    const current = Symbol();
    attempt.current = current;
    set_checking(true);
    let passed = false;
    try {
      passed = await check();
    } catch (error) {
      console.error(`[dialog] the check before "${confirm_label}" in "${title}" failed`, error);
    }
    if (attempt.current !== current) return;
    attempt.current = null;
    set_checking(false);
    if (passed) confirm();
  };

  const actions: ConfirmActions = (disabled, check) => (
    <div className="confirm-actions">
      <Button variant="ghost" onClick={on_close}>
        {cancel_label}
      </Button>
      <Button
        disabled={disabled || checking}
        variant={danger ? "danger" : "secondary"}
        onClick={() => (check ? void confirm_checked(check) : confirm())}
      >
        {confirm_label}
      </Button>
    </div>
  );
  return (
    <Dialog open={open} on_close={on_close} label={title} className="confirm-dialog">
      <h2 className="confirm-title">{title}</h2>
      {detail && <p className="confirm-detail">{detail}</p>}
      {typeof children === "function" ? children(actions) : <>{children}{actions(false)}</>}
    </Dialog>
  );
};
