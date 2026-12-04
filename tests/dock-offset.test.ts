import assert from "node:assert/strict";
import { before, test } from "node:test";
import { bundle } from "./dom-kit.ts";

type Node = { style: { setProperty: (name: string, value: string) => void } };

let dock: { dock_offset: (node: Node | null) => (() => void) | undefined; set_dock_height: (value: number) => void };

before(async () => {
  dock = await bundle(['export { dock_offset, set_dock_height } from "./src/features/shell/dock-offset.ts";'], []);
});

const consumer = () => {
  const values: string[] = [];
  const node: Node = { style: { setProperty: (name: string, value: string) => void values.push(`${name}=${value}`) } };
  return { node, values };
};

test("the dock height goes straight to each consumer instead of an ancestor every chat row inherits from", () => {
  dock.set_dock_height(0);
  const column = consumer();
  const pill = consumer();
  const release_column = dock.dock_offset(column.node);
  dock.dock_offset(pill.node);
  assert.deepEqual(column.values, ["--composer-dock-height=0px"]);
  dock.set_dock_height(147);
  assert.deepEqual(column.values.at(-1), "--composer-dock-height=147px");
  assert.deepEqual(pill.values.at(-1), "--composer-dock-height=147px");
  dock.set_dock_height(147);
  assert.equal(column.values.length, 2);
  release_column?.();
  dock.set_dock_height(212);
  assert.equal(column.values.length, 2);
  assert.deepEqual(pill.values.at(-1), "--composer-dock-height=212px");
  const late = consumer();
  dock.dock_offset(late.node);
  assert.deepEqual(late.values, ["--composer-dock-height=212px"]);
  assert.equal(dock.dock_offset(null), undefined);
});
