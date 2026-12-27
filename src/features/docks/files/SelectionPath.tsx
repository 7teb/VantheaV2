import { useEffect, useState, type RefObject } from "react";
import { AgentMessageIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { draft_key, draft_of } from "../../../state/chat-drafts.ts";
import { composer_store, set_draft_text } from "../../../state/composer.ts";
import { layout_store } from "../../../state/layout.ts";
import { close_dock, toggle_dock_expanded, ui_store } from "../../../state/ui.ts";
import { use_store } from "../../../state/use-store.ts";
import { run_bound } from "../../shell/shortcut-bindings.ts";
import { add_reference, selected_lines, type LineSpan } from "./line-reference.ts";
import { PathBar } from "./ViewerParts.tsx";

const settle_ms = 80;

const selected_range = (node: HTMLElement): Range | null => {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
    return null;
  }
  const range = selection.getRangeAt(0);
  return node.contains(range.commonAncestorContainer) ? range : null;
};

const read_span = (node: HTMLElement, range: Range): LineSpan | null => {
  const before = document.createRange();
  before.selectNodeContents(node);
  before.setEnd(range.startContainer, range.startOffset);
  return selected_lines(before.toString(), range.toString());
};

const insert_reference = (path: string, lines: LineSpan) => {
  const ui = ui_store.get();
  const key = draft_key(ui.active_chat_id, ui.project_path);
  set_draft_text(key, add_reference(draft_of(composer_store.get(), key).text, path, lines));
  document.getSelection()?.removeAllRanges();
  if (layout_store.get().drawer) {
    close_dock();
  } else if (ui.dock.expanded) {
    toggle_dock_expanded();
  }
  requestAnimationFrame(() => {
    if (!run_bound("focus_composer")) {
      return;
    }
    const input = document.activeElement;
    if (input instanceof HTMLTextAreaElement) {
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });
};

type SelectionPathProps = { path: string; meta: string; source: RefObject<HTMLPreElement | null> };

export const SelectionPath = ({ path, meta, source }: SelectionPathProps) => {
  const t = use_t();
  const [lines, set_lines] = useState<LineSpan | null>(null);
  const available = use_store(ui_store, (state) => state.dock.kind === "files" && !state.scheduled_open && !state.settings_open);

  useEffect(() => {
    const node = source.current;
    if (!node || !available) {
      return;
    }
    let timer: number | undefined;
    const change = () => {
      window.clearTimeout(timer);
      if (!selected_range(node)) {
        set_lines(null);
        return;
      }
      timer = window.setTimeout(() => {
        const range = selected_range(node);
        set_lines(range && read_span(node, range));
      }, settle_ms);
    };
    document.addEventListener("selectionchange", change);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", change);
    };
  }, [source, available]);

  if (!lines || !available) {
    return <PathBar path={path} meta={meta} />;
  }
  const label = lines.first === lines.last ? t("files.reference_line", { span: lines.first }) : t("files.reference", { span: `${lines.first}-${lines.last}` });
  return (
    <div className="files-path">
      <span className="files-path-text">{path}</span>
      <button
        type="button"
        className="files-reference"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          insert_reference(path, lines);
          set_lines(null);
        }}
      >
        <AgentMessageIcon size={14} />
        {label}
      </button>
    </div>
  );
};
