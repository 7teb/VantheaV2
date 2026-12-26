import { CubeIcon } from "../../components/icons.tsx";
import { use_t } from "../../i18n/index.ts";
import { models_store } from "../../state/models.ts";
import { use_store } from "../../state/use-store.ts";
import { model_name, type ModelChange } from "./model-change.ts";
import "./ScheduledRun.css";
import "./ModelChangeLine.css";

export const ModelChangeLine = ({ change }: { change: ModelChange }) => {
  const t = use_t();
  const catalog = use_store(models_store, (state) => state.catalog);
  return (
    <div className="run-divider-line model-change enter-fade-up">
      <div className="model-change-text">
        <CubeIcon />
        <span>{t("chat.model_changed", { from: model_name(catalog, change.from), to: model_name(catalog, change.to) })}</span>
      </div>
    </div>
  );
};
