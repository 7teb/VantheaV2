import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { default_settings } from "../electron/settings/validate.ts";
import type { ProjectEntry, SettingsView } from "../shared/settings.ts";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const alpha: ProjectEntry = { path: "D:\\work\\alpha", name: "", pinned: false, folder_id: "f1" };
const beta: ProjectEntry = { path: "D:\\work\\beta", name: "", pinned: false, folder_id: "" };
const view = (projects: ProjectEntry[]): SettingsView => ({ ...default_settings(), projects, secrets: { openrouter: false, tavily: false } });
const listeners = new Map<string, (payload: any) => void>();
let stored = view([]);
let client: any;
let restore = () => {};
let stop = () => {};

const show = (active_chat_id: string | null, project_path: string) =>
  client.ui_store.update((state: object) => ({ ...state, active_chat_id, project_path, settings_open: true }));

before(async () => {
  restore = install_dom({
    invoke: async (name, ...args) => {
      if (name === "projects:remove_all") stored = view([]);
      if (name === "projects:remove") stored = view(stored.projects.filter((entry) => entry.path !== args[0]));
      return stored;
    },
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    send: () => {},
  }).restore;
  client = await bundle([
    'export { init_settings, settings_store } from "./src/state/settings.ts";',
    'export { remove_all_projects, remove_project } from "./src/state/projects.ts";',
    'export { ui_store } from "./src/state/ui.ts";',
  ], [stub_components("none", {})]);
  stop = client.init_settings();
});

beforeEach(async () => {
  await new Promise((resolve) => setImmediate(resolve));
  stored = view([alpha, beta]);
  listeners.get("settings:changed")?.(stored);
});

after(() => {
  stop();
  restore();
});

test("removing all projects clears the folder of the open draft and leaves Settings open", async () => {
  for (const project of [alpha, beta]) {
    stored = view([alpha, beta]);
    listeners.get("settings:changed")?.(stored);
    show(null, project.path);
    await client.remove_all_projects();
    assert.equal(client.ui_store.get().project_path, "");
    assert.equal(client.ui_store.get().settings_open, true);
  }
});

test("a project removed by another client clears the draft folder here too", () => {
  show(null, alpha.path);
  listeners.get("settings:changed")?.(view([beta]));
  assert.equal(client.ui_store.get().project_path, "");
});

test("removing another project or renaming the folder keeps the draft on its project", async () => {
  show(null, alpha.path);
  await client.remove_project(beta.path);
  assert.equal(client.ui_store.get().project_path, alpha.path);
  listeners.get("settings:changed")?.(view([{ ...alpha, path: "D:\\work\\renamed" }]));
  assert.equal(client.ui_store.get().project_path, "D:\\work\\renamed");
});

test("removing the selected project still starts an empty new chat", async () => {
  show(null, alpha.path);
  await client.remove_project(alpha.path);
  assert.equal(client.ui_store.get().project_path, "");
  assert.equal(client.ui_store.get().settings_open, false);
});
