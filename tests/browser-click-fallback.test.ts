import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserTab } from "../electron/browser/state.ts";
import { analyze_page, set_vision_analyzer, visual_click } from "../electron/browser/vision.ts";
import { FakeView } from "./browser-electron-stub.ts";

const click_target = async (failure: string) => {
  const guest = new FakeView({}).webContents;
  guest.debugger.attach();
  const tab = {
    tab_id: "tab", guest, epoch: 1, debugger_attached: true, sessions: new Map(),
    snapshots: new Map(), visuals: new Map(), waiters: new Set(),
  } as unknown as BrowserTab;
  const controller = new AbortController();
  const events: string[] = [];
  const node = { backendDOMNodeId: 7, role: { value: "button" }, name: { value: "Save" } };
  tab.guest.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Runtime.evaluate") return { result: { value: { x: 0, y: 0, width: 800, height: 600 } } };
    if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
    if (method === "DOM.getNodeForLocation") {
      if (failure === "lookup") throw new Error("lookup failed");
      if (failure === "abort") controller.abort(new Error("cancelled"));
      return { backendNodeId: 7, frameId: "main" };
    }
    if (method === "Accessibility.getPartialAXTree") return { nodes: [node] };
    if (method === "DOM.resolveNode") return { object: { objectId: "button" } };
    if (method === "DOM.getContentQuads") return { quads: [[100, 80, 120, 80, 120, 100, 100, 100]] };
    if (method === "Runtime.callFunctionOn") {
      const probe = { connected: true, rect: { x: 100, y: 80, width: 20, height: 20 } };
      return { result: { value: params.arguments.length ? { ok: true } : probe } };
    }
    if (method === "Input.dispatchMouseEvent") {
      events.push(`${params.type} ${params.x},${params.y}`);
      if (params.type === failure && params.x === 110) throw new Error("reply lost");
      return {};
    }
    throw new Error(method);
  };
  const regions = [{ label: "Save", box: [0, 0, 250, 250], confidence: 1 }];
  set_vision_analyzer(async () => ({ text: JSON.stringify({ regions }), finish_reason: null }));
  const { screenshot_id } = await analyze_page(tab, "Find Save", controller.signal);
  return { tab, events, click: () => visual_click(tab, screenshot_id, "v1", controller.signal) };
};

const steps = ["mouseMoved", "mousePressed", "mouseReleased"];

for (const [index, failed] of steps.entries()) {
  test(`a lost ${failed} reply fails the visual click without a raw retry`, async () => {
    const { click, events, tab } = await click_target(failed);
    await assert.rejects(click(), /reply lost/);
    assert.deepEqual(events, steps.slice(0, index + 1).map((step) => `${step} 110,90`));
    assert.equal(tab.visuals.size, 0);
  });
}

test("a failed lookup can still click the original point exactly once", async () => {
  const { click, events } = await click_target("lookup");
  assert.equal((await click()).semantic, false);
  assert.deepEqual(events, steps.map((step) => `${step} 100,75`));
});

test("a resolved control gets one semantic click", async () => {
  const { click, events } = await click_target("none");
  assert.equal((await click()).semantic, true);
  assert.deepEqual(events, steps.map((step) => `${step} 110,90`));
});

test("cancelling lookup never dispatches input", async () => {
  const { click, events } = await click_target("abort");
  await assert.rejects(click(), /cancelled/);
  assert.deepEqual(events, []);
});
