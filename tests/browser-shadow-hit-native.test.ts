import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hit_test } from "../electron/browser/target.ts";

const page = `<!doctype html>
<style>body{margin:0}button,div{position:absolute;width:80px;height:30px;padding:0;border:0}</style>
<button id="plain" style="left:0;top:0">plain</button>
<button id="covered" style="left:100px;top:0">covered</button>
<div style="left:100px;top:0"></div>
<div id="open" style="left:0;top:50px"></div>
<div id="outer" style="left:100px;top:50px"></div>
<div id="under" style="left:200px;top:50px"></div>
<div style="left:200px;top:50px"></div>
<div id="inside" style="left:300px;top:50px"></div>
<script>
const shadow = (host, html) => {
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = "<style>button,div,span{position:absolute;left:0;top:0;width:80px;height:30px}</style>" + html;
  return root;
};
const nested = shadow(shadow(outer, "<div id='middle'></div>").getElementById("middle"), "<button>nested</button>");
window.targets = {
  plain,
  covered: document.getElementById("covered"),
  shadow: shadow(document.getElementById("open"), "<button>in a shadow root</button>").querySelector("button"),
  nested: nested.querySelector("button"),
  text: nested.querySelector("button").firstChild,
  covered_from_outside: shadow(under, "<button>under</button>").querySelector("button"),
  covered_inside: shadow(inside, "<button>inside</button><span></span>").querySelector("button"),
};
</script>`;

const probe = `Object.fromEntries(Object.entries(targets).map(([name, target]) => {
  const box = (target.nodeType === 3 ? target.parentElement : target).getBoundingClientRect();
  return [name, (${hit_test}).call(target, box.x + box.width / 2, box.y + box.height / 2).ok];
}))`;

const main_script = `
const { app, BrowserWindow } = require("electron");
const path = require("node:path");
app.setPath("userData", path.join(__dirname, "profile"));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: false, nodeIntegration: false } });
  try {
    await win.loadURL(${JSON.stringify(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)});
    console.log("VX_RESULT " + JSON.stringify(await win.webContents.executeJavaScript(${JSON.stringify(probe)})));
    win.destroy();
    app.quit();
  } catch (error) {
    console.error(String(error));
    app.exit(1);
  }
});`;

test("a control inside an open shadow root counts as hit, a covered one does not", { skip: process.platform !== "win32", timeout: 40000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vx-shadow-native-"));
  try {
    await fs.mkdir(path.join(dir, "profile"));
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
      child.on("error", reject);
      child.on("close", resolve);
    });
    clearTimeout(timer);
    const line = output.split("\n").find((entry) => entry.startsWith("VX_RESULT "));
    assert.ok(line, `no result, exit ${code}: ${errors.slice(-600)}`);
    assert.deepEqual(JSON.parse(line.slice("VX_RESULT ".length)), {
      plain: true,
      covered: false,
      shadow: true,
      nested: true,
      text: true,
      covered_from_outside: false,
      covered_inside: false,
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
