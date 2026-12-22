import { useEffect, useState } from "react";
import type { DataFolder, DataFolderPlan, DataFolderProgress, DataFolderRefusal } from "../../../../shared/ipc/storage.ts";
import { api } from "../../../api/bridge.ts";
import { Button } from "../../../components/Button.tsx";
import { ConfirmDialog } from "../../../components/Dialog.tsx";
import { Skeleton } from "../../../components/Skeleton.tsx";
import { use_t, type MessageKey, type Translate } from "../../../i18n/index.ts";
import { format_size } from "../../chat/media.ts";
import { SettingsGroup, SettingsRow } from "../SettingsLayout.tsx";
import { ipc_error_text } from "./ipc-error.ts";

type ChosenPlan = Exclude<DataFolderPlan, { kind: "refused" }>;

const refusal_texts: Record<DataFolderRefusal, MessageKey> = {
  current: "privacy.data_current",
  overlap: "privacy.data_overlap",
  not_empty: "privacy.data_not_empty",
  space: "privacy.data_space",
};

const refusal_text = (t: Translate, plan: Extract<DataFolderPlan, { kind: "refused" }>) =>
  t(refusal_texts[plan.reason], { need: format_size(plan.bytes), free: format_size(plan.free) });

const progress_text = (t: Translate, plan: ChosenPlan | null, progress: DataFolderProgress | null) => {
  if (plan?.kind === "move" && !progress) {
    return t("privacy.data_preparing");
  }
  if (!progress || progress.done >= progress.total) {
    return t("privacy.data_restarting");
  }
  return t("privacy.data_copying", { done: format_size(progress.done), total: format_size(progress.total) });
};

const confirm_texts = (t: Translate, plan: ChosenPlan) =>
  plan.kind === "move"
    ? { title: t("privacy.data_move_title"), detail: t("privacy.data_move_detail", { size: format_size(plan.bytes), path: plan.target }), button: t("privacy.data_move_btn") }
    : { title: t("privacy.data_adopt_title"), detail: t("privacy.data_adopt_detail", { path: plan.target }), button: t("privacy.data_adopt_btn") };

export const DataFolderGroup = () => {
  const t = use_t();
  const [folder, set_folder] = useState<DataFolder | null>(null);
  const [chosen, set_chosen] = useState<ChosenPlan | null>(null);
  const [confirming, set_confirming] = useState(false);
  const [moving, set_moving] = useState(false);
  const [checking, set_checking] = useState(false);
  const [progress, set_progress] = useState<DataFolderProgress | null>(null);
  const [error, set_error] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .invoke("storage:folder")
      .then((value) => {
        if (live) {
          set_folder(value);
          set_error(value.move_error ? t("privacy.data_move_failed", { error: value.move_error }) : null);
        }
      })
      .catch((failure: unknown) => {
        console.error("[settings] reading the data folder failed", failure);
        if (live) {
          set_error(ipc_error_text(failure));
        }
      });
    const stop = api.on("storage:progress", set_progress);
    return () => {
      live = false;
      stop();
    };
  }, [t]);

  const pick = async () => {
    set_error(null);
    set_checking(true);
    try {
      const plan = await api.invoke("storage:pick");
      if (plan?.kind === "refused") {
        set_error(refusal_text(t, plan));
      } else if (plan) {
        set_chosen(plan);
        set_confirming(true);
      }
    } catch (failure) {
      console.error("[settings] choosing the data folder failed", failure);
      set_error(ipc_error_text(failure));
    } finally {
      set_checking(false);
    }
  };

  const apply = async (plan: ChosenPlan) => {
    set_moving(true);
    set_progress(null);
    try {
      await api.invoke("storage:apply", plan.target);
    } catch (failure) {
      console.error(`[settings] moving the data folder to ${plan.target} failed`, failure);
      set_error(ipc_error_text(failure));
      set_moving(false);
    }
  };

  const reveal = (target: string) =>
    api.invoke("shell:reveal_path", target).catch((failure: unknown) => {
      console.error(`[settings] opening the data folder ${target} failed`, failure);
      set_error(ipc_error_text(failure));
    });

  const texts = chosen ? confirm_texts(t, chosen) : null;

  return (
    <SettingsGroup label={t("privacy.data_group")}>
      <SettingsRow label={t("privacy.data_folder")} hint={moving ? progress_text(t, chosen, progress) : folder?.path} error={error}>
        {folder ? (
          <>
            <Button variant="ghost" disabled={moving} onClick={() => void reveal(folder.path)}>
              {t("privacy.data_open")}
            </Button>
            <Button disabled={moving || checking} onClick={() => void pick()}>
              {t("privacy.data_change")}
            </Button>
          </>
        ) : (
          !error && <Skeleton width={150} height={30} radius={9} />
        )}
        {chosen && texts && (
          <ConfirmDialog
            open={confirming}
            title={texts.title}
            detail={texts.detail}
            confirm_label={texts.button}
            cancel_label={t("common.cancel")}
            on_confirm={() => void apply(chosen)}
            on_close={() => set_confirming(false)}
          />
        )}
      </SettingsRow>
    </SettingsGroup>
  );
};
