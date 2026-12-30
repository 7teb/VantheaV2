import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelEntry } from "../shared/models.ts";
import { provider_groups } from "../src/features/composer/provider-groups.ts";

const entry = (id: string, provider: string): ModelEntry => ({
  id,
  label: id,
  provider,
  provider_order: ["shared-route"],
  efforts: ["medium"],
  default_effort: "medium",
  vision: false,
  context_length: 128_000,
  max_output: 16_000,
  reasoning_passback: false,
});

const first = entry("anthropic/first", "Anthropic");
const second = entry("anthropic/second", "Anthropic");
const other = entry("moonshotai/third", "Moonshot");
const custom = entry("new-company/fourth", "New Company");

test("the active provider comes first without changing catalog order inside each group", () => {
  const models = Object.freeze([first, other, second, custom]);
  const groups = provider_groups(models, "Moonshot");
  assert.deepEqual(groups.map((group) => group.name), ["Moonshot", "Anthropic", "New Company"]);
  assert.equal(groups[0].icon, "moonshotai");
  assert.deepEqual(groups[1].models, [first, second]);
  assert.equal(groups[1].models[0], first);
});

test("a refreshed catalog can drop a provider or introduce a new one", () => {
  assert.deepEqual(provider_groups([custom, other], "Anthropic").map((group) => group.models), [[custom], [other]]);
  assert.deepEqual(provider_groups([], "Moonshot"), []);
  assert.deepEqual(provider_groups([custom]), [{ name: "New Company", icon: "new-company", models: [custom] }]);
});
