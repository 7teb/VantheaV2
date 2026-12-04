import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const source = (path: string) => new URL(`../src/${path}`, import.meta.url);

test("chat rows are styled without :has(), so a change in one row never restyles the whole document", () => {
  const folder = source("features/chat/");
  const sheets = readdirSync(folder).filter((name) => name.endsWith(".css"));
  assert.ok(sheets.includes("ChatSlot.css") && sheets.includes("AssistantMessage.css"));
  for (const name of sheets) {
    assert.equal(readFileSync(new URL(name, folder), "utf8").includes(":has("), false, name);
  }
});

test("composer slot rules read the popover attribute instead of :has(), so typing never restyles the whole document", () => {
  const text = readFileSync(source("features/composer/ComposerPopover.css"), "utf8");
  const slot_rules = text.match(/\.composer-slot[^{]*\{/g) ?? [];
  assert.ok(slot_rules.some((rule) => rule.includes('[data-popover="open"]')));
  for (const rule of slot_rules) {
    assert.equal(rule.includes(":has("), false, rule);
  }
});
