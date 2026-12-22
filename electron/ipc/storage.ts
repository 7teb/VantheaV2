import { app, dialog, type OpenDialogOptions } from "electron";
import path from "node:path";
import type { DataFolderProgress } from "../../shared/ipc/storage.ts";
import { main_window } from "../app/window.ts";
import { get_settings } from "../settings/store.ts";
import { require_string } from "../storage/coerce.ts";
import { last_move_error } from "../storage/location.ts";
import { storage_paths } from "../storage/paths.ts";
import { apply_data_move, plan_data_move } from "../storage/relocate.ts";
import { emit, handle } from "./handle.ts";

const dialog_title = { en: "Choose the data folder", de: "Datenordner wählen" } as const;

const open_dialog = (options: OpenDialogOptions) => {
  const window = main_window();
  return window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options);
};

const progress_emitter = () => {
  let last = 0;
  return (progress: DataFolderProgress) => {
    const now = Date.now();
    if (now - last < 100 && progress.done < progress.total) {
      return;
    }
    last = now;
    emit("storage:progress", progress);
  };
};

export const register_storage_ipc = () => {
  handle("storage:folder", () => ({ path: storage_paths().root, move_error: last_move_error() }));
  handle("storage:pick", async () => {
    const result = await open_dialog({ title: dialog_title[get_settings().language], properties: ["openDirectory", "createDirectory"] });
    const chosen = result.filePaths[0];
    return result.canceled || !chosen ? null : plan_data_move(storage_paths().root, chosen);
  });
  handle("storage:apply", async (value) => {
    const target = require_string(value, "data folder", 2000);
    if (!path.isAbsolute(target)) {
      throw new Error(`the data folder must be an absolute path, got ${target}`);
    }
    const paths = storage_paths();
    const kind = await apply_data_move(paths.user_data, paths.root, target, progress_emitter());
    console.info(`[storage] restarting to ${kind === "move" ? "finish moving the data folder to" : "use the data folder"} ${target}`);
    setImmediate(() => {
      app.relaunch();
      app.quit();
    });
  });
};
