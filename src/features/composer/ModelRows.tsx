import type { ModelEntry } from "../../../shared/models.ts";
import { class_names } from "../../components/class-names.ts";
import { CheckIcon, ChevronRightIcon } from "../../components/icons.tsx";
import { ProviderMark } from "./ProviderMark.tsx";
import type { ProviderGroup } from "./provider-groups.ts";

const one_column_rows = 7;

type ProviderRowsProps = { groups: ProviderGroup[]; current: string | undefined; on_browse: (group: ProviderGroup) => void };

export const ProviderRows = ({ groups, current, on_browse }: ProviderRowsProps) => (
  <div className="model-menu-rows is-providers">
    {groups.map((group) => (
      <button
        key={group.name}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-current={group.name === current || undefined}
        data-provider={group.icon}
        tabIndex={-1}
        className="menu-item"
        onClick={() => on_browse(group)}
      >
        <ProviderMark id={group.icon} size={17} />
        <span className="menu-item-label">{group.name}</span>
        {group.name === current && <CheckIcon size={15} />}
        <ChevronRightIcon size={14} className="model-menu-next" />
      </button>
    ))}
  </div>
);

type ModelRowsProps = { models: ModelEntry[]; chosen: string; on_pick: (model: ModelEntry) => void };

export const ModelRows = ({ models, chosen, on_pick }: ModelRowsProps) => (
  <div className={class_names("model-menu-rows", models.length > one_column_rows && "is-long")}>
    {models.map((entry) => (
      <button key={entry.id} type="button" role="menuitemradio" aria-checked={entry.id === chosen} tabIndex={-1} className="menu-item" onClick={() => on_pick(entry)}>
        <span className="menu-item-label">{entry.label}</span>
        {entry.id === chosen && <CheckIcon />}
      </button>
    ))}
  </div>
);
