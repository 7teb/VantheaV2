import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { catalog_choice, has_major, message_choice, same_choice, type ModelCatalog, type ModelChoice, type ModelEntry } from "../shared/models.ts";
import type { AssistantMessage } from "../shared/chat.ts";
import type { ApiContext } from "../electron/api/router.ts";
import { resolve_run_options } from "../electron/api/options.ts";
import { parse_choice } from "../electron/chats/files.ts";
import { build_system_prompt } from "../electron/prompts/index.ts";
import { default_settings, normalize_settings } from "../electron/settings/validate.ts";
import type { Tool } from "../electron/tools/types.ts";

const entry = (over: Partial<ModelEntry> = {}): ModelEntry => ({
  id: "vendor/a",
  label: "A",
  provider: "Vendor",
  provider_order: ["vendor"],
  efforts: ["low", "medium", "high"],
  default_effort: "medium",
  vision: false,
  context_length: 100_000,
  max_output: 10_000,
  reasoning_passback: false,
  ...over,
});

const catalog = { models: [entry(), entry({ id: "vendor/b", major: "medium" })] } as unknown as ModelCatalog;

test("a choice stored with effort major becomes Major on with the effort it ran at", () => {
  assert.deepEqual(catalog_choice(catalog.models, { model: "vendor/a", effort: "major", pro: false }), { model: "vendor/a", effort: "high", major: true, pro: false });
  assert.deepEqual(catalog_choice(catalog.models, { model: "vendor/b", effort: "major", pro: false }), { model: "vendor/b", effort: "medium", major: true, pro: false });
  const plain: ModelChoice = { model: "vendor/a", effort: "low", major: true, pro: false };
  assert.deepEqual(catalog_choice(catalog.models, plain), plain);
});

test("Major survives saving and loading a choice and the settings, and off stays off", () => {
  assert.deepEqual(parse_choice({ model: "vendor/a", effort: "medium", major: true, pro: false }), { model: "vendor/a", effort: "medium", major: true, pro: false });
  assert.deepEqual(parse_choice({ model: "vendor/a", effort: "medium", pro: false }), { model: "vendor/a", effort: "medium", pro: false });
  assert.equal(normalize_settings({ effort: "low", major: true }, default_settings()).major, true);
  assert.equal(normalize_settings({ effort: "low" }, default_settings()).major, false);
});

test("a change of Major alone counts as another choice", () => {
  const choice: ModelChoice = { model: "vendor/a", effort: "low", pro: false };
  assert.equal(same_choice(choice, { ...choice }), true);
  assert.equal(same_choice(choice, { ...choice, major: true }), false);
});

test("the choice of a chat's last answer keeps Major and its effort", () => {
  const answer = { role: "assistant", model: "vendor/a", effort: "low", major: true } as AssistantMessage;
  assert.deepEqual(message_choice(catalog, [answer]), { model: "vendor/a", effort: "low", major: true, pro: false });
});

test("the prompt delegates proactively with Major on at any effort, and only then", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-major-prompt-"));
  try {
    const prompt = (major: boolean) =>
      build_system_prompt({
        model: entry(),
        settings: default_settings(),
        mode: "auto",
        plan: false,
        personality: "pragmatic",
        project_root: root,
        chat_id: "major-prompt-chat",
        tools: [{ spec: { name: "deploy_agent" } } as unknown as Tool],
        user_attachments: true,
        major,
        deferred_mcp: [],
        role: null,
      });
    assert.match(await prompt(true), /<major_mode>/);
    assert.doesNotMatch(await prompt(false), /<major_mode>/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("the API keeps a session's Major until a request names an effort", async () => {
  const stored: ModelChoice = { model: "vendor/a", effort: "low", major: true, pro: false };
  const context = { session_meta: () => ({ choice: stored }), settings: () => ({ model: "vendor/a", effort: "low", major: false }), model_catalog: async () => catalog } as unknown as ApiContext;
  assert.deepEqual((await resolve_run_options(context, "major-api", {})).choice, stored);
  assert.deepEqual((await resolve_run_options(context, "major-api", { effort: "high" })).choice, { model: "vendor/a", effort: "high", pro: false });
  const named = (await resolve_run_options(context, "major-api", { effort: "major" })).choice;
  assert.equal(named.effort, "high");
  assert.equal(has_major(named), true);
});
