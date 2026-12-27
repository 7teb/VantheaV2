import assert from "node:assert/strict";
import path from "node:path";
import { before, test } from "node:test";
import { build } from "esbuild";
import { invalidate_tab } from "../electron/browser/state.ts";
import type { BrowserTab } from "../electron/browser/state.ts";
import { FakeView } from "./browser-electron-stub.ts";

let browser: typeof import("../electron/browser/screenshot.ts");

before(async () => {
  const built = await build({
    entryPoints: ["electron/browser/screenshot.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    alias: { electron: path.resolve("tests/browser-electron-stub.ts") },
  });
  browser = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
});

const click_screenshot = async (change: string, semantic: boolean) => {
  const guest = new FakeView({}).webContents;
  guest.url = "https://example.test/first";
  guest.debugger.attach();
  const tab = {
    tab_id: "tab", guest, epoch: 1, debugger_attached: true, sessions: new Map(),
    snapshot_seq: 0, snapshots: new Map(), visuals: new Map(), waiters: new Set(),
  } as unknown as BrowserTab;
  const events: string[] = [];
  tab.guest.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Runtime.evaluate") return { result: { value: { x: 0, y: 0, width: 800, height: 600 } } };
    if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
    if (method === "Accessibility.getFullAXTree") return { nodes: [] };
    if (method === "DOM.getNodeForLocation") {
      if (change === "reload") invalidate_tab(tab, true);
      if (change === "zoom") guest.zoom = 2;
      if (change === "route" || change === "rejection") guest.url += "#second";
      if (change === "rejection") throw new Error("lookup failed");
      return semantic ? { backendNodeId: 7, frameId: "main" } : {};
    }
    if (method === "Accessibility.getPartialAXTree") return { nodes: [{ backendDOMNodeId: 7, role: { value: "button" } }] };
    if (method === "DOM.resolveNode") return { object: { objectId: "button" } };
    if (method === "DOM.getContentQuads") return { quads: [[1, 1, 21, 1, 21, 21, 1, 21]] };
    if (method === "Runtime.callFunctionOn") {
      const probe = { connected: true, rect: { x: 1, y: 1, width: 20, height: 20 } };
      return { result: { value: params.arguments.length ? { ok: true } : probe } };
    }
    if (method === "Input.dispatchMouseEvent") {
      events.push(params.type);
      if (change === "hover" && params.type === "mouseMoved") invalidate_tab(tab, true);
      return {};
    }
    throw new Error(method);
  };
  const signal = new AbortController().signal;
  const { snapshot_id } = await browser.take_screenshot(tab, false, [], signal);
  return { events, click: () => browser.point_click(tab, snapshot_id, { x: 10, y: 10 }, signal) };
};

for (const semantic of [true, false]) {
  const kind = semantic ? "control" : "raw point";
  for (const change of ["reload", "route", "zoom", "hover"]) {
    test(`a ${change} during ${kind} lookup or movement prevents the press`, async () => {
      const { click, events } = await click_screenshot(change, semantic);
      await assert.rejects(click(), /changed.*browser_screenshot/);
      assert.deepEqual(events, change === "hover" ? ["mouseMoved"] : []);
    });
  }

  test(`a stable screenshot still clicks the ${kind} once`, async () => {
    const { click, events } = await click_screenshot("none", semantic);
    assert.equal((await click()).clicked, semantic);
    assert.deepEqual(events, ["mouseMoved", "mousePressed", "mouseReleased"]);
  });
}

test("a failed lookup after navigation cannot fall back to raw coordinates", async () => {
  const { click, events } = await click_screenshot("rejection", false);
  await assert.rejects(click(), /changed.*browser_screenshot/);
  assert.deepEqual(events, []);
});
