import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { ApiContext } from "../electron/api/router.ts";
import { misc_routes } from "../electron/api/routes-misc.ts";
import { turn_diffs } from "../electron/turn-diff/index.ts";
import type { DiffScope } from "../shared/turn-diff.ts";
import { repo_with, skip_without_git, write } from "./git-kit.ts";
import { open_turn, start_service } from "./turn-diff-service-kit.ts";

const options = { skip: skip_without_git };

before(start_service);

const invoke = (name: string, chat_id: string, ...args: unknown[]) =>
  name === "turn_diff:summaries" ? turn_diffs.summaries(chat_id, args[0] as DiffScope[]) : turn_diffs.file(chat_id, args[0] as DiffScope, args[1] as string);

const context = { invoke, session_meta: (id: string) => ({ id }) } as unknown as ApiContext;

const file_text = async (chat_id: string, file: string): Promise<string> => {
  const url = new URL(`http://127.0.0.1/v1/sessions/${chat_id}/diff?path=${encodeURIComponent(file)}`);
  return JSON.stringify(await misc_routes.diff({ context, url, params: { id: chat_id } } as unknown as Parameters<typeof misc_routes.diff>[0]));
};

test("repeated file requests show the edits made in between and find newly changed files", options, async () => {
  const root = await repo_with("api-diff-file", { "a.txt": "a\n" });
  await open_turn("api-diff", "t1", root);
  await write(root, { "a.txt": "first edit\n" });
  assert.match(await file_text("api-diff", "a.txt"), /first edit/);
  await write(root, { "a.txt": "second edit\n", "new.txt": "brand new\n" });
  assert.match(await file_text("api-diff", "a.txt"), /second edit/);
  assert.match(await file_text("api-diff", "new.txt"), /brand new/);
});
