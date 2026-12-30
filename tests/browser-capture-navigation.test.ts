import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { build, type Plugin } from "esbuild";

let vision: any;
const fixture = { viewport: null as any };
const stubs: Record<string, string> = {
  "input.ts": 'export const viewport=(...args)=>globalThis.browser_capture_fixture.viewport(...args); export const click_point=async()=>{};',
  "cdp.ts": 'export const cdp=async()=>({});export const ensure_debugger=async()=>{};export const read_frames=async()=>new Map();export const frame_session=()=>"";',
  "refs.ts": 'export const sweep_stores=()=>{};',
  "target.ts": 'export const describe=()=>"";export const live_node=async()=>({});',
};
const plugin: Plugin = { name: "browser-capture-stub", setup(api) {
  api.onResolve({ filter: /[\\/](?:input|cdp|refs|target)\.ts$/ }, (args) => ({ path: path.basename(args.path), namespace: "capture-stub" }));
  api.onLoad({ filter: /.*/, namespace: "capture-stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
} };
const bundle = async (entry: string) => {
  const built = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", write: false, plugins: [plugin], logLevel: "silent" });
  return import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
};
before(async () => {
  (globalThis as any).browser_capture_fixture = fixture;
  vision = await bundle('export {analyze_page,capture_view,set_vision_analyzer} from "./electron/browser/vision.ts";');
});
after(() => {
  Reflect.deleteProperty(globalThis, "browser_capture_fixture");
});

const image = { getSize: () => ({ width: 100, height: 80 }), toPNG: () => Buffer.from("old page") };
const tab = () => ({ tab_id: "tab", epoch: 1, url: "https://old.test/", visuals: new Map(), guest: { capturePage: async () => image, isDestroyed: () => false, getURL: () => "https://old.test/", getZoomFactor: () => 1 } });
for (const phase of ["capture", "viewport", "analysis"]) test(`navigation during ${phase} cannot publish a visual for another document`, async () => {
  const page = tab();
  const move = () => { page.epoch++; page.url = "https://new.test/"; page.guest.getURL = () => page.url; };
  page.guest.capturePage = async () => { if (phase === "capture") move(); return image; };
  fixture.viewport = async () => { if (phase === "viewport") move(); return { x: 0, y: 0, width: 100, height: 80 }; };
  vision.set_vision_analyzer(async () => { if (phase === "analysis") move(); return { text: '{"summary":"old pixels","regions":[]}', finish_reason: null }; });
  await assert.rejects(vision.analyze_page(page, "what is shown", new AbortController().signal), /changed|navigat|stale/i);
  assert.equal(page.visuals.size, 0);
});

test("a stable capture keeps its original URL and usable visual", async () => {
  const page = tab();
  fixture.viewport = async () => ({ x: 0, y: 0, width: 100, height: 80 });
  vision.set_vision_analyzer(async () => ({ text: '{"summary":"stable","regions":[]}', finish_reason: null }));
  const answer = await vision.analyze_page(page, "what is shown", new AbortController().signal);
  assert.equal(answer.url, page.url);
  assert.equal(page.visuals.get(answer.screenshot_id).epoch, 1);
});

for (const changed of ["epoch", "url"]) test(`capture rejects a ${changed}-only document change`, async () => {
  const page = tab();
  page.guest.capturePage = async () => {
    if (changed === "epoch") page.epoch++;
    else page.guest.getURL = () => "https://old.test/#section";
    return image;
  };
  fixture.viewport = async () => ({ x: 0, y: 0, width: 100, height: 80 });
  await assert.rejects(vision.capture_view(page, new AbortController().signal), /changed/);
});
