import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { default_settings } from "../electron/settings/validate.ts";
import type { SettingsView } from "../shared/settings.ts";
import { hook_fields } from "../shared/hooks.ts";
import { hook } from "./hooks-kit.ts";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const initial: SettingsView = { ...default_settings(), language: "en", notification_sound: true, secrets: { openrouter: false, tavily: false } };
const local = { ...initial, language: "de" as const };
const external = { ...local, notification_sound: false };
let current = initial;
let notify: (view: SettingsView) => void;
let load: () => Promise<SettingsView>;
const saves: { resolve: (value: SettingsView) => void; reject: (error: Error) => void }[] = [];
let client: Awaited<ReturnType<typeof bundle>>;
let restore: () => void;
let stop: () => void;

before(async () => {
  const dom = install_dom({
    invoke: async (name) => {
      if (name === "settings:get") return load();
      assert.ok(["settings:update", "projects:update", "hooks:save"].includes(name));
      return new Promise<SettingsView>((resolve, reject) => saves.push({ resolve, reject }));
    },
    on: (name, listener) => {
      assert.equal(name, "settings:changed");
      notify = listener;
      return () => undefined;
    },
    send: () => undefined,
  });
  restore = dom.restore;
  client = await bundle([
    'export * from "./src/state/settings.ts";',
    'export { rename_project } from "./src/state/projects.ts";',
    'export { save_hook } from "./src/state/hooks.ts";',
  ], [stub_components("none", {})]);
  load = async () => current;
  stop = client.init_settings();
  await new Promise((resolve) => setImmediate(resolve));
});

beforeEach(() => {
  saves.length = 0;
  current = initial;
  load = async () => current;
  notify(initial);
});

after(() => {
  stop();
  restore();
});

test("a second client changes sound before the desktop language save returns", async () => {
  const save = client.update_settings({ language: "de" });
  notify(local);
  current = external;
  notify(current);
  saves[0].resolve(local);
  assert.equal(await save, true);
  assert.deepEqual(client.settings_store.get(), external);
});

test("late settings reads cannot undo a new settings event", async () => {
  let resume: (view: SettingsView) => void = () => undefined;
  load = () => new Promise((resolve) => { resume = resolve; });
  const pending = client.reload_settings();
  current = external;
  notify(current);
  resume(initial);
  await pending;
  assert.deepEqual(client.settings_store.get(), external);
});

test("a rejected earlier save and a late rollback event reconcile after both requests drain", async () => {
  const first = client.update_settings({ language: "de" });
  const second = client.update_settings({ notification_sound: false });
  notify(local);
  assert.equal(client.settings_store.get()?.notification_sound, false);
  saves[1].resolve(external);
  assert.equal(await second, true);
  current = { ...initial, notification_sound: false };
  notify(current);
  saves[0].reject(new Error("first save failed"));
  assert.equal(await first, false);
  assert.deepEqual(client.settings_store.get(), current);
});

for (const kind of ["project", "hook"]) {
  test(`late ${kind} replies cannot undo another client's newer settings`, async () => {
    const save = kind === "project"
      ? client.rename_project("demo", "updated")
      : client.save_hook({ kind: "global" }, hook_fields(hook({ enabled: false })), null);
    current = { ...initial, notification_sound: false };
    notify(current);
    saves[0].resolve(initial);
    await save;
    assert.deepEqual(client.settings_store.get(), current);
  });
}
