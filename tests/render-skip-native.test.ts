import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const sheets = ["styles/tokens.css", "styles/motion.css", "components/Collapsible.css", "features/chat/TurnFold.css", "features/chat/ChatSlot.css"];

const page = (links: string) => `<!doctype html><html><head>${links}<style>body{margin:0}.chat-scroll{height:600px;overflow-y:auto}.row{height:200px}.overhang{margin-left:-16px;height:20px}</style></head><body>
<div class="chat-scroll"><div class="chat-column">${Array.from({ length: 60 }, (_, index) => `<div class="row" id="row${index}">${index === 0 ? '<div class="overhang" id="overhang"></div>' : `<div id="inside${index}"></div>`}</div>`).join("")}</div></div>
<div class="collapsible-body" data-open="false"><div class="collapsible-clip"><span class="spin" id="closed"></span><span class="label-morph-item spin" id="morph"></span></div></div>
<div class="collapsible-body" data-open="true"><div class="collapsible-clip"><span class="spin" id="open"></span></div></div>
<div class="turn-fold-item" data-folded="true"><div class="turn-fold-clip"><span class="spin" id="folded"></span></div></div>
<script>
window.probe = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
  const state = (id) => document.getElementById(id).getAnimations()[0]?.playState ?? "none";
  const overhang = document.getElementById("overhang").getBoundingClientRect();
  resolve({
    closed: state("closed"),
    morph: state("morph"),
    open: state("open"),
    folded: state("folded"),
    overhang_hit: document.elementFromPoint(overhang.left + 4, overhang.top + 10)?.id ?? "",
    near_rendered: document.getElementById("overhang").checkVisibility({ contentVisibilityAuto: true }),
    far_rendered: document.getElementById("inside50").checkVisibility({ contentVisibilityAuto: true }),
  });
})));
</script></body></html>`;

test("closed and folded parts pause their animations, and chat rows far from view skip rendering without clipping what overhangs them", { skip: process.platform !== "win32", timeout: 30000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vx-render-skip-"));
  try {
    await fs.mkdir(path.join(dir, "profile"));
    const links = sheets.map((sheet) => `<link rel="stylesheet" href="${pathToFileURL(path.resolve("src", sheet)).href}">`).join("");
    await fs.writeFile(path.join(dir, "index.html"), page(links));
    await fs.writeFile(path.join(dir, "main.cjs"), `const {app,BrowserWindow}=require('electron');const path=require('node:path');app.setPath('userData',path.join(__dirname,'profile'));app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:900,height:700,webPreferences:{contextIsolation:true,sandbox:true}});try{await win.loadFile(path.join(__dirname,'index.html'));const data=await win.webContents.executeJavaScript('window.probe()');console.log('VX_RESULT '+JSON.stringify(data));win.destroy();app.quit()}catch(e){console.error(String(e));app.exit(1)}});`);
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
    const timer = setTimeout(() => child.kill(), 20000);
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    clearTimeout(timer);
    assert.equal(code, 0, errors.slice(-1000));
    const line = output.split(/\r?\n/).find((entry) => entry.startsWith("VX_RESULT "));
    assert.ok(line, output + errors.slice(-1000));
    const observed = JSON.parse(line.slice("VX_RESULT ".length));
    assert.deepEqual(observed, { closed: "paused", morph: "running", open: "running", folded: "paused", overhang_hit: "overhang", near_rendered: true, far_rendered: false });
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
