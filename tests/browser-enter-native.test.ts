import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { build } from "esbuild";

const page = `<!doctype html>
<form id="form" action="/done"><input id="field" name="q" value="find me"><button id="send" type="submit">Send</button></form>
<form id="blocked"><input id="guarded"></form>
<textarea id="area">one</textarea>
<div id="editor" contenteditable="true">line</div>
<button id="button">Go</button>
<a id="link" href="#there">There</a>
<script>
window.counts = {};
const count = (name) => { window.counts[name] = (window.counts[name] || 0) + 1; };
document.addEventListener("submit", (event) => { count("submit " + event.target.id); if (!window.navigate) event.preventDefault(); });
document.addEventListener("keydown", (event) => count("keydown"));
document.addEventListener("keypress", (event) => count("keypress"));
document.addEventListener("keyup", (event) => count("keyup"));
for (const id of ["button", "link"]) document.getElementById(id).addEventListener("click", () => count("click " + id));
document.getElementById("guarded").addEventListener("keydown", (event) => event.preventDefault());
</script>`;

const cases: [name: string, field: string, key: string, modifiers: string[]][] = [
  ["field", "field", "Enter", []],
  ["field_shift", "field", "Enter", ["Shift"]],
  ["field_control", "field", "Enter", ["Control"]],
  ["guarded", "guarded", "Enter", []],
  ["area", "area", "Enter", []],
  ["editor", "editor", "Enter", []],
  ["button", "button", "Enter", []],
  ["link", "link", "Enter", []],
  ["backspace", "area", "Backspace", []],
];

const focus_field = (id: string): string => `(() => {
  window.counts = {};
  const field = document.getElementById(${JSON.stringify(id)});
  field.focus();
  if (field.setSelectionRange) field.setSelectionRange(field.value.length, field.value.length);
  else if (field.isContentEditable) getSelection().selectAllChildren(field), getSelection().collapseToEnd();
})()`;

const main_script = `
const { app, BrowserWindow } = require("electron");
const http = require("node:http");
const path = require("node:path");
const { press_key } = require("./input.cjs");
app.setPath("userData", path.join(__dirname, "profile"));
const server = http.createServer((request, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(request.url.startsWith("/done") ? "<p id=done>" + request.url + "</p>" : ${JSON.stringify(page)});
});
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await win.loadURL("http://127.0.0.1:" + server.address().port + "/");
    const run = (code) => win.webContents.executeJavaScript(code);
    await run("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    const tab = { tab_id: "probe", guest: win.webContents, debugger_attached: false, sessions: new Map(), snapshots: new Map(), visuals: new Map(), waiters: new Set(), epoch: 1 };
    const signal = new AbortController().signal;
    const results = {};
    for (const [name, script, key, modifiers] of ${JSON.stringify(cases.map(([name, field, key, modifiers]) => [name, focus_field(field), key, modifiers]))}) {
      await run(script);
      await press_key(tab, key, modifiers, signal);
      results[name] = await run("window.counts");
    }
    results.area_text = await run("document.getElementById('area').value");
    results.editor_blocks = await run("document.getElementById('editor').innerText.split('\\\\n').length");
    await run("window.navigate = true; " + ${JSON.stringify(focus_field("field"))});
    const loaded = new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
    await press_key(tab, "Enter", [], signal);
    await Promise.race([loaded, new Promise((resolve, reject) => setTimeout(() => reject(new Error(JSON.stringify(results))), 3000))]);
    results.landed = await run("document.getElementById('done').textContent");
    console.log("VX_RESULT " + JSON.stringify(results));
    win.destroy();
    app.quit();
  } catch (error) {
    console.error(String(error));
    app.exit(1);
  }
});`;

test("Enter in the browser submits forms, clicks a focused button and adds a line like a real key press", { skip: process.platform !== "win32", timeout: 40000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vx-enter-native-"));
  try {
    await fs.mkdir(path.join(dir, "profile"));
    await build({
      entryPoints: [path.resolve("electron/browser/input.ts")],
      outfile: path.join(dir, "input.cjs"),
      bundle: true,
      platform: "node",
      format: "cjs",
      external: ["electron"],
      logLevel: "silent",
    });
    await fs.writeFile(path.join(dir, "main.cjs"), main_script);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(path.resolve("node_modules/electron/dist/electron.exe"), [path.join(dir, "main.cjs")], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let errors = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    const timer = setTimeout(() => child.kill(), 30000);
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    clearTimeout(timer);
    const line = output.split(/\r?\n/).find((entry) => entry.startsWith("VX_RESULT "));
    assert.ok(line, `exit code ${code}: ${errors.slice(-1000)}`);
    const results = JSON.parse(line.slice("VX_RESULT ".length));
    const pressed = { keydown: 1, keypress: 1, keyup: 1 };
    assert.deepEqual(results.field, { ...pressed, "submit form": 1 });
    assert.deepEqual(results.field_shift, { ...pressed, "submit form": 1 });
    assert.deepEqual(results.field_control, { keydown: 1, keyup: 1 });
    assert.deepEqual(results.guarded, { keydown: 1, keyup: 1 });
    assert.deepEqual(results.area, pressed);
    assert.deepEqual(results.editor, pressed);
    assert.deepEqual(results.button, { ...pressed, "click button": 1 });
    assert.equal(results.link["click link"], 1);
    assert.deepEqual(results.backspace, { keydown: 1, keyup: 1 });
    assert.equal(results.area_text, "one");
    assert.equal(results.editor_blocks > 1, true);
    assert.equal(results.landed, "/done?q=find+me");
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
