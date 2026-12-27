import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bundle, install_dom, quiet_vx } from "./dom-kit.ts";

const summary = (status: "running" | "completed") => ({
  agent_id: "agent",
  chat_id: "a",
  runs: [{ run_id: "run", status, prompt: "read", report: status === "running" ? "" : "done" }],
});

type Reply = { resolve: (value: unknown) => void; reject: (error: Error) => void };

const replies: Reply[] = [];
const listeners = new Map<string, (payload: unknown) => void>();
let client: any;
let restore: () => void;
let stop: () => void;

before(async () => {
  const dom = install_dom({
    ...quiet_vx,
    invoke: (name, id) => {
      assert.equal(name, "agents:list");
      if (id === "b") return Promise.resolve([]);
      return new Promise((resolve, reject) => replies.push({ resolve, reject }));
    },
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
  });
  restore = dom.restore;
  client = await bundle(['export * from "./src/state/agents.ts";', 'export { running_runs } from "./src/state/agents-reduce.ts";'], []);
  stop = client.init_agents();
});

after(() => {
  stop();
  restore();
});

for (const outcome of ["reply", "failure"]) {
  test(`an old agent list ${outcome} cannot settle a new visit to the same chat`, async (t) => {
    replies.length = 0;
    await client.load_agents(null);
    const first = client.load_agents("a");
    await client.load_agents("b");
    listeners.get("agents:changed")?.(summary("completed"));
    const second = client.load_agents("a");
    const logs = t.mock.method(console, "error", () => {});
    if (outcome === "reply") replies[0].resolve([summary("running")]);
    else replies[0].reject(new Error("old list"));
    await first;
    const pending = client.agents_store.get();
    assert.equal(pending.pending, true);
    assert.equal(pending.known_runs.run.status, "completed");
    assert.equal(logs.mock.callCount(), outcome === "reply" ? 0 : 1);
    replies[1].resolve([summary("completed")]);
    await second;
    const state = client.agents_store.get();
    assert.equal(state.status, "ready");
    assert.equal(state.pending, false);
    assert.equal(state.agents[0].runs[0].report, "done");
    assert.equal(client.running_runs(state.agents), 0);
  });
}
