import assert from "node:assert/strict";
import { test } from "node:test";
import { compress_above_bytes, send_plan } from "../electron/model/plan/send.ts";
import { create_watchdog, transport_with } from "../electron/model/transport.ts";
import { fake_source, with_source } from "./plan-harness.ts";

test("stopping during compression avoids starting a late account lookup", async () => {
  const { source } = fake_source();
  const controller = new AbortController();
  const watchdog = create_watchdog(controller.signal);
  let lookups = 0;
  source.access_token = async () => {
    lookups += 1;
    return "fixture";
  };
  const transport = transport_with({ fetch: async () => assert.fail("unexpected post") });
  try {
    await with_source(source, async () => {
      const pending = send_plan("x".repeat(compress_above_bytes + 1), undefined, watchdog, transport);
      controller.abort();
      await assert.rejects(pending, { name: "AbortError" });
      assert.equal(lookups, 0);
    });
  } finally {
    watchdog.dispose();
  }
});

test("stopping while discarding a 401 avoids starting renewal", async () => {
  const { source, renewed } = fake_source();
  const controller = new AbortController();
  const watchdog = create_watchdog(controller.signal);
  const transport = transport_with({
    fetch: async () => new Response(new ReadableStream({ cancel: () => controller.abort() }), { status: 401 }),
  });
  try {
    await with_source(source, async () => {
      await assert.rejects(send_plan("{}", undefined, watchdog, transport), { name: "AbortError" });
      assert.deepEqual(renewed, []);
    });
  } finally {
    watchdog.dispose();
  }
});
