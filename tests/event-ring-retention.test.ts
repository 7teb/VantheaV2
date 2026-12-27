import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("evicted frames are released while live frames remain replayable before compaction", () => {
  const ring_url = new URL("../electron/remote/ring.ts", import.meta.url);
  const probe = `
    import { create_ring } from ${JSON.stringify(ring_url.href)};
    import { setImmediate as tick } from "node:timers/promises";
    const ring = create_ring(2);
    const push = (size) => new WeakRef(ring.push((seq) => ({ value: { seq }, size })).value);
    const expired = push(2);
    const current = push(1);
    await tick();
    global.gc();
    const before = [Boolean(expired.deref()), current.deref() === ring.after(1)[0].value];
    const oversized = push(3);
    await tick();
    global.gc();
    console.log(JSON.stringify([...before, Boolean(current.deref()), Boolean(oversized.deref()), ring.oldest()]));
  `;
  const result = execFileSync(process.execPath, ["--expose-gc", "--input-type=module", "--eval", probe], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(result), [false, true, false, false, 4]);
});
