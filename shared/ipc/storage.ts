import { emit, invoke } from "./channel.ts";

export type DataFolder = { path: string; move_error: string | null };

export type DataFolderRefusal = "current" | "overlap" | "not_empty" | "space";

export type DataFolderPlan =
  | { kind: "move"; target: string; bytes: number }
  | { kind: "adopt"; target: string }
  | { kind: "refused"; target: string; reason: DataFolderRefusal; bytes: number; free: number };

export type DataFolderProgress = { done: number; total: number };

export const storage_channels = {
  "storage:folder": invoke<[], DataFolder>(),
  "storage:pick": invoke<[], DataFolderPlan | null>(),
  "storage:apply": invoke<[target: string], void>(),
  "storage:progress": emit<DataFolderProgress>(),
} as const;
