import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const python = process.platform === "win32" ? "python" : "python3";
const script = path.resolve("skills/design/effects-lab/tools/scaffold.py");

for (const style of ["wireframe_3d", "compose"]) {
  test(`the ${style} scaffold refuses an occupied output before writing any file`, async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vx-scaffold-"));
    const build = () => spawnSync(python, [script, style, dir], { encoding: "utf8" });
    try {
      const file = path.join(dir, "app.js");
      const code = "const result = 42;\n";
      await fs.writeFile(file, code);
      const refused = build();
      if (refused.error && "code" in refused.error && refused.error.code === "ENOENT") {
        t.skip("Python is unavailable");
        return;
      }
      assert.ifError(refused.error);
      assert.equal(await fs.readFile(file, "utf8"), code);
      assert.notEqual(refused.status, 0);
      assert.deepEqual(await fs.readdir(dir), ["app.js"]);
      await fs.rename(file, path.join(dir, "other.js"));
      const created = build();
      assert.equal(created.status, 0, created.stderr);
      assert.equal(await fs.readFile(path.join(dir, "other.js"), "utf8"), code);
      for (const name of ["app.js", "index.html", "styles.css", "helpers.js", "base.css"]) {
        await fs.access(path.join(dir, name));
      }
      if (style === "compose") await fs.access(path.join(dir, "ad.css"));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}
