import { test } from "node:test";
import { run_chaos } from "./chaos-chats.ts";

const only = Number(process.env.VX_CHAOS_SEED ?? 0);

const runs = Number(process.env.VX_CHAOS_RUNS ?? 100);

const first = Number(process.env.VX_CHAOS_FROM ?? 1);

const seeds = only ? [only] : Array.from({ length: runs }, (_, index) => first + index);

test("chats keep their messages, titles, notes and attachments through random orders, disk errors and restarts", async () => {
  for (const seed of seeds) {
    await run_chaos(seed, 150);
  }
});
