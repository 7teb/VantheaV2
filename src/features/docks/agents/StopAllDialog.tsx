import { ConfirmDialog } from "../../../components/Dialog.tsx";
import { use_t } from "../../../i18n/index.ts";

type StopAllDialogProps = { open: boolean; running: number; on_confirm: () => void; on_close: () => void };

export const StopAllDialog = ({ open, running, on_confirm, on_close }: StopAllDialogProps) => {
  const t = use_t();
  return (
    <ConfirmDialog
      open={open}
      title={t("team.main_stop_title")}
      detail={t(running === 1 ? "team.main_stop_detail_one" : "team.main_stop_detail_other", { n: running })}
      confirm_label={t("team.main_stop")}
      cancel_label={t("common.cancel")}
      danger
      on_confirm={on_confirm}
      on_close={on_close}
    />
  );
};
