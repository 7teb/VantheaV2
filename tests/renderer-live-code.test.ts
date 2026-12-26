import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { live_code, split_blocks } from "../src/components/markdown-blocks.ts";
import { bundle, install_dom, quiet_vx, stub_components, type FakeElement } from "./dom-kit.ts";

const line = "const query: string = 42;\n";

const body = line.repeat(200);

test("only a long code block that is still being written counts as live", () => {
  assert.deepEqual(live_code(split_blocks(`Before\n\n\`\`\`ts\n${body}`).at(-1) ?? ""), { language: "ts", code: body.trimEnd() });
  assert.equal(live_code("```ts\nshort"), null);
  assert.equal(live_code(`Text\n\`\`\`ts\n${body}`), null);
  assert.equal(live_code(`\`\`\`ts title\n${body}`), null);
  assert.equal(live_code(`\`\`\`ts\n${body}\`\`\``), null);
  assert.equal(live_code(`\`\`\`ts\n${body} \`\`\`\`\nAfter`), null);
  assert.equal(live_code(`~~~c++\r\n${body}~~~\r\n`), null);
  assert.deepEqual(live_code(`~~~~c++\n${body}~~~`), { language: "c++", code: `${body}~~~` });
});

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};
let now = 0;

const show = (text: string, streaming: boolean) => client.flushSync(() => root.render(client.createElement(client.Markdown, { text, streaming })));

const code_element = () => container.matching((element) => element.nodeName === "CODE")[0];

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { Markdown } from "./src/components/Markdown.tsx";',
      'export { highlighter } from "./src/components/use-highlight.ts";',
    ],
    [stub_components("none", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
  mock.method(performance, "now", () => (now += String(new Error().stack).includes("use_live_highlight") ? 5 : 0));
});

after(() => {
  root?.unmount();
  mock.restoreAll();
  restore();
});

test("live code keeps its colors, is colored again only now and then, and ends fully colored in the same block", async () => {
  const open = `\`\`\`ts\n${body}`;
  show(open, true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  show(`${open}let a`, true);
  const first = code_element();
  assert.equal(first?.className, "hljs");
  const colored = first?.childNodes[0] as FakeElement;
  const html = String((colored as any).innerHTML);
  assert.match(html, /hljs-keyword/);
  show(`${open}let ab`, true);
  assert.equal(String(((code_element()?.childNodes[0]) as any).innerHTML), html);
  now += 1000;
  show(`${open}let ab = 1;\n`, true);
  assert.notEqual(String(((code_element()?.childNodes[0]) as any).innerHTML), html);
  const block = container.matching((element) => element.nodeName === "PRE")[0];
  show(`${open}let ab = 1;\n\`\`\``, false);
  assert.equal(container.matching((element) => element.nodeName === "PRE")[0], block);
  assert.match(String((code_element() as any).innerHTML), /ab = <span class="hljs-number">1<\/span>/);
});
