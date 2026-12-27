import { useMemo, type CSSProperties } from "react";
import { decoration_of, type GitDecoration, type GitDecorations } from "../../../../shared/git/decorations.ts";
import type { DirEntry } from "../../../../shared/ipc/files.ts";
import { IconButton } from "../../../components/Button.tsx";
import { ChevronRightIcon, CloseIcon, file_type_icon, FolderGitIcon, NavFolderIcon, NavFolderOpenIcon, SearchIcon } from "../../../components/icons.tsx";
import { Skeleton, SkeletonRows } from "../../../components/Skeleton.tsx";
import { TextField } from "../../../components/TextField.tsx";
import { use_t } from "../../../i18n/index.ts";
import { files_store, set_query, shown_view, toggle_dir } from "../../../state/files.ts";
import { base_name, parent_dir, tree_rows, type TreeRow } from "../../../state/files-tree.ts";
import { use_store } from "../../../state/use-store.ts";
import { FileFavorites, PinRow, use_file_pins } from "./FileFavorites.tsx";
import { GitBadge } from "./git/GitBadge.tsx";
import { use_git_decorations } from "./git/use-shown-git.ts";

const indent = (depth: number) => ({ "--depth": depth }) as CSSProperties;

const entry_icon = (entry: DirEntry, open: boolean, nested_repo: boolean) => {
  if (entry.kind === "file") {
    return file_type_icon(entry.name);
  }
  if (nested_repo) {
    return <FolderGitIcon bright />;
  }
  return open ? <NavFolderOpenIcon /> : <NavFolderIcon />;
};

const decoration_for = (decorations: GitDecorations | null, path: string, dir: boolean): GitDecoration | null =>
  decorations ? decoration_of(decorations, path, dir) : null;

const row_git = (decoration: GitDecoration | null, dir: boolean): string | undefined =>
  decoration && (!dir || decoration.status === "ignored") ? decoration.status : undefined;

type RowsProps = { active: string | null; pinned: Set<string>; on_open: (path: string) => void; on_pin: (path: string) => void };

type EntryRowProps = Pick<RowsProps, "on_open" | "on_pin"> & { entry: DirEntry; depth: number; open: boolean; active: boolean; pinned: boolean; decoration: GitDecoration | null };

const EntryRow = ({ entry, depth, open, active, pinned, decoration, on_open, on_pin }: EntryRowProps) => {
  const dir = entry.kind === "dir";
  const nested_repo = decoration?.entry?.nested_repo === true;
  const activate = () => {
    if (dir) {
      toggle_dir(entry.path);
      return;
    }
    on_open(entry.path);
  };
  const row = (
    <button
      type="button"
      className="files-row"
      style={indent(depth)}
      data-active={active}
      data-git={row_git(decoration, dir)}
      aria-expanded={dir ? open : undefined}
      onClick={activate}
    >
      <span className="files-row-chevron" data-open={open}>
        {dir && <ChevronRightIcon />}
      </span>
      <span className="files-row-icon">{entry_icon(entry, open, nested_repo)}</span>
      <span className="files-row-label">{entry.name}</span>
      <GitBadge decoration={decoration} dir={dir} />
    </button>
  );
  if (dir) {
    return row;
  }
  return (
    <PinRow path={entry.path} pinned={pinned} toggle={on_pin}>
      {row}
    </PinRow>
  );
};

type NoteRowProps = { row: Exclude<TreeRow, { kind: "entry" }> };

const NoteRow = ({ row }: NoteRowProps) => {
  const t = use_t();
  if (row.kind === "loading") {
    return (
      <div className="files-note-row" style={indent(row.depth)} aria-busy="true">
        <Skeleton width="42%" height={10} radius={4} />
      </div>
    );
  }
  return (
    <div className="files-note-row" style={indent(row.depth)}>
      {row.kind === "more" ? t("files.more", { n: row.count }) : t("files.folder_failed")}
    </div>
  );
};

const RowsSkeleton = () => <SkeletonRows widths={[58, 44, 66, 50, 38, 62]} row_height={26} icon className="files-rows-skeleton" />;

const TreeRows = ({ active, pinned, on_open, on_pin }: RowsProps) => {
  const dirs = use_store(files_store, (state) => shown_view(state).dirs);
  const expanded = use_store(files_store, (state) => shown_view(state).expanded);
  const rows = useMemo(() => tree_rows(dirs, expanded), [dirs, expanded]);
  const decorations = use_git_decorations();
  const top = dirs[""];
  if (!top || top.status === "loading") {
    return <RowsSkeleton />;
  }
  return rows.map((row) =>
    row.kind === "entry" ? (
      <EntryRow
        key={row.entry.path}
        entry={row.entry}
        depth={row.depth}
        open={row.open}
        active={row.entry.path === active}
        pinned={pinned.has(row.entry.path)}
        decoration={decoration_for(decorations, row.entry.path, row.entry.kind === "dir")}
        on_open={on_open}
        on_pin={on_pin}
      />
    ) : (
      <NoteRow key={`${row.kind}:${row.path}`} row={row} />
    ),
  );
};

const MatchRows = ({ active, pinned, on_open, on_pin }: RowsProps) => {
  const t = use_t();
  const matches = use_store(files_store, (state) => shown_view(state).matches);
  const decorations = use_git_decorations();
  if (matches.status === "failed") {
    return <p className="files-tree-note">{t("files.find_failed")}</p>;
  }
  if (matches.query === "") {
    return <RowsSkeleton />;
  }
  if (matches.paths.length === 0) {
    return <p className="files-tree-note">{t("files.no_matches")}</p>;
  }
  return (
    <>
      {matches.paths.map((path) => {
        const decoration = decoration_for(decorations, path, false);
        return (
          <PinRow key={path} path={path} pinned={pinned.has(path)} toggle={on_pin}>
            <button type="button" className="files-row files-match" data-active={path === active} data-git={row_git(decoration, false)} onClick={() => on_open(path)}>
              <span className="files-row-icon">{file_type_icon(path)}</span>
              <span className="files-match-name">{base_name(path)}</span>
              <span className="files-match-dir">{parent_dir(path)}</span>
              <GitBadge decoration={decoration} dir={false} />
            </button>
          </PinRow>
        );
      })}
      {matches.truncated && <p className="files-tree-note">{t("files.matches_capped")}</p>}
    </>
  );
};

type FileTreeProps = { on_open: (path: string) => void };

const ProjectTree = ({ root, on_open }: FileTreeProps & { root: string }) => {
  const t = use_t();
  const { pins, toggle, collapse } = use_file_pins(root);
  const query = use_store(files_store, (state) => shown_view(state).query);
  const active = use_store(files_store, (state) => shown_view(state).active);
  const filtering = query.trim() !== "";

  return (
    <div className="files-tree">
      <div className="files-bar">
        <TextField
          className="files-filter"
          value={query}
          on_change={set_query}
          placeholder={t("files.filter")}
          aria-label={t("files.filter")}
          icon={<SearchIcon />}
          trailing={
            query && (
              <IconButton label={t("files.clear_filter")} size="sm" tooltip={false} className="files-filter-clear" onClick={() => set_query("")}>
                <CloseIcon />
              </IconButton>
            )
          }
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.stopPropagation();
              set_query("");
            }
          }}
        />
      </div>
      <div className="files-tree-scroll">
        {filtering ? (
          <MatchRows active={active} pinned={pins.paths} on_open={on_open} on_pin={toggle} />
        ) : (
          <>
            <FileFavorites pins={pins} active={active} on_open={on_open} on_pin={toggle} on_collapse={collapse} />
            <TreeRows active={active} pinned={pins.paths} on_open={on_open} on_pin={toggle} />
          </>
        )}
      </div>
    </div>
  );
};

export const FileTree = ({ on_open }: FileTreeProps) => {
  const root = use_store(files_store, (state) => shown_view(state).root.root?.path ?? "");
  return <ProjectTree key={root} root={root} on_open={on_open} />;
};
