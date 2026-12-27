import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { load_file_pins, pin_labels, save_file_pins } from "../src/features/docks/files/file-pins.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

const memory_storage = () => {
  const data = new Map<string, string>();
  const value = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, raw: string) => data.set(key, raw),
    removeItem: (key: string) => data.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
  return data;
};

test("pins keep insertion order and collapse state per project, even with matching root names", () => {
  const data = memory_storage();
  save_file_pins("D:/demo", { paths: new Set(["src/main.ts", "README.md"]), collapsed: true });
  save_file_pins("E:/demo", { paths: new Set(["index.ts"]), collapsed: false });
  const first = load_file_pins("D:/demo");
  assert.deepEqual([...first.paths], ["src/main.ts", "README.md"]);
  assert.equal(first.collapsed, true);
  save_file_pins("D:/demo", { paths: new Set(), collapsed: false });
  assert.equal(data.size, 1);
  assert.deepEqual(load_file_pins("D:/demo"), { paths: new Set(), collapsed: false });
  assert.deepEqual(load_file_pins("E:/demo"), { paths: new Set(["index.ts"]), collapsed: false });
});

test("restoring pins ignores invalid paths and collapses duplicate entries", () => {
  const data = memory_storage();
  save_file_pins("D:/demo", { paths: new Set(["index.ts"]), collapsed: false });
  const [key] = data.keys();
  data.set(
    key,
    JSON.stringify({
      paths: ["index.ts", "../other.ts", "/root.ts", "C:/file.ts", null, "src\\a.ts", "index.ts", "src/a.ts"],
      collapsed: "false",
    }),
  );
  assert.deepEqual(load_file_pins("D:/demo"), { paths: new Set(["index.ts", "src/a.ts"]), collapsed: false });
});

test("unavailable storage leaves favorites usable without persistence", (t) => {
  t.mock.method(console, "error", () => {});
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("storage unavailable");
    },
  });
  assert.doesNotThrow(() => save_file_pins("D:/demo", { paths: new Set(["index.ts"]), collapsed: false }));
  assert.deepEqual(load_file_pins("D:/demo"), { paths: new Set(), collapsed: false });
});

test("duplicate names show only the parent directories needed to distinguish them", () => {
  const paths = new Set(["index.ts", "src/lib/index.ts", "test/lib/index.ts", "lib/index.ts", "app/ui/index.ts", "src/readme.md"]);
  const labels = pin_labels(paths);
  assert.deepEqual(
    labels.map((label) => label.hint),
    ["./", "src/lib", "test/lib", "./lib", "ui", ""],
  );
  assert.deepEqual(labels[1], { path: "src/lib/index.ts", name: "index.ts", hint: "src/lib" });
});
