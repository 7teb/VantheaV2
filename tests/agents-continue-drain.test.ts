import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { cancel_agent, continue_agent, deploy_agent } from "../electron/agents/runner.ts";
import { load_context } from "../electron/agents/store.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { cancelled, completed, request, root, scripts, start_runner, stop_runner, type Script } from "./agents-runner-harness.ts";
import { deferred, sender_of, stepper } from "./peer-flow-kit.ts";

before(start_runner);

after(async () => {
  await writes_settled(path.join(root, "agents", "index.json"));
  await stop_runner();
});

test("immediate continuation reads the cancelled run's final context before adding its own task", async () => {
  const started = deferred();
  const drain = deferred();
  const tasks = (messages: ApiMessage[]) => messages.filter((message) => message.role === "user" && message.instruction).map((message) => message.content);
  let received: ApiMessage[] = [];
  const answer: Script = async (messages) => {
    received = messages.slice();
    return completed({ content: "second answer" });
  };
  scripts.set("first task", stepper([async () => {
    started.resolve();
    await drain.promise;
    return cancelled;
  }, answer]));
  scripts.set("second task", answer);
  const { agent, live, run } = sender_of(deploy_agent(request("first task")));
  await started.promise;
  assert.equal(cancel_agent(agent), true);
  assert.equal(run.status, "cancelled");
  assert.equal(live.controller.signal.aborted, true);
  const pending = continue_agent(agent, request("second task"));
  await setImmediate();
  drain.resolve();
  const next = sender_of(await pending);
  await Promise.all([live.done, next.live.done]);
  assert.deepEqual(tasks(received), ["first task", "second task"]);
  assert.equal(next.run.status, "completed");
  const saved = await load_context(agent);
  assert.deepEqual(tasks(saved), ["first task", "second task"]);
  assert.equal(saved.at(-1)?.content, "second answer");
});

test("Stop ends the wait for a cancelled run that is still finishing", async () => {
  const started = deferred();
  const drain = deferred();
  scripts.set("slow task", async () => {
    started.resolve();
    await drain.promise;
    return cancelled;
  });
  const { agent, live } = sender_of(deploy_agent(request("slow task")));
  await started.promise;
  cancel_agent(agent);
  const stop = new AbortController();
  const pending = continue_agent(agent, request("never starts"), stop.signal);
  await setImmediate();
  stop.abort(new Error("stopped by the user"));
  await assert.rejects(pending, /stopped by the user/);
  assert.equal(agent.runs.length, 1);
  drain.resolve();
  await live.done;
});
