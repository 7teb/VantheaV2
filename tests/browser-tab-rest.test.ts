import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { hold_tab, rest_after_ms, settle_tab, stop_rest } from "../electron/browser/activity.ts";

type Tab = Parameters<typeof settle_tab>[0];

const fake_tab = () => {
  const calls: string[] = [];
  const surface = { isDestroyed: () => false, showInactive: () => calls.push("show"), hide: () => calls.push("hide") };
  const guest = { isDestroyed: () => false, setBackgroundThrottling: (allowed: boolean) => calls.push(allowed ? "throttle" : "full") };
  const tab = { guest, surface, host: surface, busy: 0, resting: false, rest_timer: null } as unknown as Tab;
  return { tab, calls, surface };
};

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));

afterEach(() => mock.timers.reset());

test("a parked tab rests after its last browser call and wakes before the next one runs", async () => {
  const { tab, calls } = fake_tab();
  settle_tab(tab);
  mock.timers.tick(rest_after_ms - 1);
  assert.deepEqual(calls, []);
  mock.timers.tick(1);
  assert.deepEqual(calls, ["throttle", "hide"]);

  await hold_tab(tab, async () => {
    assert.deepEqual(calls.slice(2), ["full", "show"]);
    mock.timers.tick(rest_after_ms * 3);
    assert.deepEqual(calls.slice(4), []);
  });
  mock.timers.tick(rest_after_ms - 1);
  assert.deepEqual(calls.slice(4), []);
  mock.timers.tick(1);
  assert.deepEqual(calls.slice(4), ["throttle", "hide"]);
});

test("a tab shown in the pane never rests, and rests again once parked", () => {
  const { tab, calls, surface } = fake_tab();
  tab.host = {} as Tab["host"];
  settle_tab(tab);
  mock.timers.tick(rest_after_ms * 3);
  assert.deepEqual(calls, []);
  tab.host = surface as unknown as Tab["host"];
  settle_tab(tab);
  mock.timers.tick(rest_after_ms);
  assert.deepEqual(calls, ["throttle", "hide"]);
});

test("a closed tab drops its pending rest", () => {
  const { tab, calls } = fake_tab();
  settle_tab(tab);
  stop_rest(tab);
  mock.timers.tick(rest_after_ms * 3);
  assert.deepEqual(calls, []);
});

test("a tab closed while a browser call still runs sets no timer and is not touched again", async () => {
  const { tab, calls } = fake_tab();
  let destroyed = false;
  tab.guest.isDestroyed = () => destroyed;
  tab.surface.isDestroyed = () => destroyed;
  await hold_tab(tab, async () => {
    stop_rest(tab);
    destroyed = true;
  });
  mock.timers.tick(rest_after_ms * 2);
  assert.equal(tab.rest_timer, null);
  assert.deepEqual(calls, []);
});
