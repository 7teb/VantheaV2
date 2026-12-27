import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { CollapsibleBody } from "../../../components/Collapsible.tsx";
import { IconButton } from "../../../components/Button.tsx";
import { ChevronRightIcon, file_type_icon, PinFileIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { load_file_pins, pin_labels, save_file_pins, type FilePins } from "./file-pins.ts";
import "./FileFavorites.css";

export const use_file_pins = (root: string) => {
  const [initial] = useState(() => load_file_pins(root));
  const [pins, set_pins] = useState(initial);
  useEffect(() => {
    if (pins !== initial) {
      save_file_pins(root, pins);
    }
  }, [root, pins, initial]);
  const toggle = useCallback((path: string) => {
    set_pins((state) => {
      const paths = new Set(state.paths);
      if (paths.delete(path)) {
        return { ...state, paths };
      }
      paths.add(path);
      return { collapsed: false, paths };
    });
  }, []);
  const collapse = () => set_pins((state) => ({ ...state, collapsed: !state.collapsed }));
  return { pins, toggle, collapse };
};

type PinRowProps = { path: string; pinned: boolean; toggle: (path: string) => void; children: ReactNode };

export const PinRow = ({ path, pinned, toggle, children }: PinRowProps) => {
  const t = use_t();
  const label = t(pinned ? "files.unpin" : "files.pin", { path });

  return (
    <div className="files-pin-row" data-path={path} data-pinned={pinned}>
      {children}
      <IconButton label={label} size="sm" tooltip={false} className="files-pin" onClick={() => toggle(path)}>
        <PinFileIcon filled={pinned} />
      </IconButton>
    </div>
  );
};

type FavoritesProps = { pins: FilePins; active: string | null; on_open: (path: string) => void; on_pin: (path: string) => void; on_collapse: () => void };

export const FileFavorites = ({ pins, active, on_open, on_pin, on_collapse }: FavoritesProps) => {
  const t = use_t();
  const id = useId();
  const entries = useMemo(() => pin_labels(pins.paths), [pins.paths]);
  if (entries.length === 0) {
    return null;
  }

  return (
    <div className="files-favorites">
      <button className="files-favorites-toggle" type="button" aria-controls={id} aria-expanded={!pins.collapsed} onClick={on_collapse}>
        <ChevronRightIcon plain size={14} />
        {t("files.favorites")}
      </button>
      <CollapsibleBody id={id} open={!pins.collapsed}>
        {entries.map(({ path, name, hint }) => (
          <PinRow key={path} path={path} pinned toggle={on_pin}>
            <button type="button" className="files-row" aria-label={path} data-active={active === path} onClick={() => on_open(path)}>
              <span className="files-row-icon">{file_type_icon(name)}</span>
              <span className="files-row-label">{name}</span>
              {hint && <span className="files-pin-hint">{hint}</span>}
            </button>
          </PinRow>
        ))}
      </CollapsibleBody>
    </div>
  );
};
