import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { flush_journal } from "../electron/agents/journal.ts";
import { agent_approval_key } from "../electron/agents/live.ts";
import { cancel_agent, continue_agent, deploy_agent, init_agents, shutdown_agents_sync } from "../electron/agents/runner.ts";
import { get_agent, run_file } from "../electron/agents/store.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import { resolve_decision } from "../electron/permissions/approvals.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import type { Tool } from "../electron/tools/types.ts";
import { block_until_abort, completed, events, model, request, reviewer, root, scripts, start_runner, stop_runner, stream, tools, wait_for } from "./agents-runner-harness.ts";
import { assert_tool_protocol, done, parallel, tool_contents } from "./concurrent-kit.ts";
import { calls, deferred, sender_of, stepper } from "./peer-flow-kit.ts";

let dir = "";

const vision_model = { ...model, id: "test/vision-model", vision: true, audio: true };

before(async () => {
  await start_runner();
  dir = path.join(root, "agents");
});

after(async () => {
  await writes_settled(path.join(dir, "index.json"));
  await stop_runner();
});

const reopen = async (started: ReturnType<typeof sender_of>, crashed: string) => {
  cancel_agent(started.agent);
  await started.live.done;
  await writes_settled(path.join(dir, "index.json"));
  dir = crashed;
  await init_agents({ dir, stream, resolve_tools: () => tools, side_model: async () => "", review_call: reviewer.call, models: async () => [model, vision_model] });
  const agent = get_agent(started.agent.agent_id);
  assert.ok(agent);
  assert.equal(agent.runs.at(-1)?.status, "interrupted");
  return agent;
};

const crash = async (started: ReturnType<typeof sender_of>, name: string) => {
  await writes_settled(path.join(dir, "index.json"));
  await flush_journal(run_file(started.agent.agent_id, started.run.run_id));
  const crashed = path.join(root, name);
  await fs.cp(dir, crashed, { recursive: true });
  return reopen(started, crashed);
};

const quit = async (started: ReturnType<typeof sender_of>, name: string) => {
  const crashed = path.join(root, name);
  shutdown_agents_sync();
  cpSync(dir, crashed, { recursive: true });
  return reopen(started, crashed);
};

const kill = async (started: ReturnType<typeof sender_of>, name: string) => {
  const crashed = path.join(root, name);
  cpSync(dir, crashed, { recursive: true });
  return reopen(started, crashed);
};

const texts = (messages: ApiMessage[]) => messages.slice(1).flatMap((message) => (typeof message.content === "string" && !message.content.startsWith("[Internal app event") ? [message.content] : []));

test("an agent the app lost in a crash continues with every finished step of that run, also the second time", async () => {
  tools.splice(0, tools.length, parallel("probe", async (_ctx, args) => done(`result ${args.at}`)));
  const waiting = [deferred(), deferred()];
  const seen: ApiMessage[][] = [];
  scripts.set("crash rounds", stepper([
    async () => calls(["probe", { at: 1 }]),
    async () => calls(["probe", { at: 2 }]),
    async (messages, signal) => {
      waiting[0]?.resolve();
      return block_until_abort(messages, signal);
    },
    async (messages) => {
      seen.push([...messages]);
      return calls(["probe", { at: 3 }]);
    },
    async (messages, signal) => {
      waiting[1]?.resolve();
      return block_until_abort(messages, signal);
    },
    async (messages) => {
      seen.push([...messages]);
      return completed({ content: "finished" });
    },
  ]));
  const first = sender_of(deploy_agent(request("crash rounds")));
  await waiting[0]?.promise;
  const second = sender_of(await continue_agent(await crash(first, "crashed-once"), request("go on")));
  await waiting[1]?.promise;
  assert.deepEqual(texts(seen[0] ?? []), ["crash rounds", "result 1", "result 2", "go on"]);
  const third = sender_of(await continue_agent(await crash(second, "crashed-twice"), request("and finish")));
  await third.live.done;
  assert_tool_protocol(seen[1] ?? []);
  assert.deepEqual(texts(seen[1] ?? []), ["crash rounds", "result 1", "result 2", "go on", "result 3", "and finish"]);
  assert.deepEqual((await fs.readdir(path.join(dir, third.agent.agent_id))).filter((name) => name.startsWith("context")), ["context.json"]);
});

test("a crash while tools run keeps the finished result and marks the open call as possibly done", async () => {
  const running = deferred();
  tools.splice(0, tools.length, parallel("quick", async () => done("quick result")), parallel("slow", (ctx) => new Promise((resolve) => {
    running.resolve();
    ctx.signal.addEventListener("abort", () => resolve(done("too late")), { once: true });
  })));
  let seen: ApiMessage[] = [];
  scripts.set("crash tools", stepper([
    async () => calls(["quick", {}], ["slow", {}]),
    async (messages) => {
      seen = [...messages];
      return completed({ content: "finished" });
    },
  ]));
  const started = sender_of(deploy_agent(request("crash tools")));
  await running.promise;
  await wait_for(() => events.some((event) => event.run_id === started.run.run_id && event.type === "tool_end"));
  const next = sender_of(await continue_agent(await crash(started, "crashed-tools"), request("go on")));
  await next.live.done;
  assert_tool_protocol(seen);
  const [quick, slow] = tool_contents(seen);
  assert.equal(quick, "quick result");
  assert.match(String(slow), /^\[interrupted: the run stopped while this call was running\. Part of its work may already be done/);
  assert.deepEqual(texts(seen).at(-1), "go on");
});

const not_executed = "[not executed: the run stopped before this call ran]";

const asking = (ran: (signal: AbortSignal) => Promise<void>): Tool => parallel("ask", async (ctx) => {
  const decision = await ctx.approve({ kind: "memory", action: "remember", text: "x" });
  if (decision.approved) {
    await ran(ctx.signal);
  }
  return done(decision.approved ? "saved" : "declined");
});

const approval_of = (run_id: string) => {
  const event = events.find((entry) => entry.run_id === run_id && entry.type === "tool_approval");
  assert.ok(event?.type === "tool_approval");
  return event.request.request_id;
};

const until_asked = (run_id: string) => wait_for(() => events.some((event) => event.run_id === run_id && event.type === "tool_approval"));

const continued = async (name: string, agent: Awaited<ReturnType<typeof crash>>) => {
  let seen: ApiMessage[] = [];
  scripts.set(name, async (messages) => {
    seen = [...messages];
    return completed({ content: "finished" });
  });
  await sender_of(await continue_agent(agent, request("go on"))).live.done;
  assert_tool_protocol(seen);
  return seen;
};

for (const [way, end] of [["crashed", crash], ["quit", quit]] as const) {
  test(`a call still waiting for approval when the app ${way} is reported as not executed`, async () => {
    let ran = false;
    tools.splice(0, tools.length, asking(async () => {
      ran = true;
    }));
    const name = `ask ${way}`;
    scripts.set(name, async () => calls(["ask", {}]));
    const started = sender_of(deploy_agent(request(name)));
    await until_asked(started.run.run_id);
    const seen = await continued(name, await end(started, `asked-${way}`));
    assert.equal(ran, false);
    assert.deepEqual(tool_contents(seen), [not_executed]);
  });
}

test("a call that was approved right before the app was killed is still reported as possibly done", async () => {
  const running = deferred();
  tools.splice(0, tools.length, asking((signal) => new Promise((resolve) => {
    running.resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  })));
  scripts.set("ask approved", async () => calls(["ask", {}]));
  const started = sender_of(deploy_agent(request("ask approved")));
  await until_asked(started.run.run_id);
  await writes_settled(path.join(dir, "index.json"));
  await flush_journal(run_file(started.agent.agent_id, started.run.run_id));
  assert.ok(resolve_decision(agent_approval_key(started.run.run_id), approval_of(started.run.run_id), { approved: true, grant: "once", feedback: "" }));
  await running.promise;
  const seen = await continued("ask approved", await kill(started, "asked-approved"));
  assert.match(String(tool_contents(seen)[0]), /^\[interrupted: the run stopped while this call was running\./);
});

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const attached = "shot.png. It is attached in the user message after this tool result.";

const media_tools = () => [
  parallel("look", async () => done(attached, { images: [{ bytes: png, mime: "image/png", label: "[shot]" }] })),
  parallel("listen", async () => done("clip.wav, heard below", { audio: { bytes: Buffer.from("clip"), format: "wav", seconds: 1, label: "[clip]" } })),
  parallel("plain", async () => done("plain result")),
  asking(async () => undefined),
];

const media_run = async (name: string) => {
  tools.splice(0, tools.length, ...media_tools());
  scripts.set(name, async () => calls(["look", {}], ["listen", {}], ["plain", {}], ["ask", {}]));
  const started = sender_of(deploy_agent(request(name, { model: vision_model })));
  await until_asked(started.run.run_id);
  await wait_for(() => events.filter((event) => event.run_id === started.run.run_id && event.type === "tool_end").length === 3);
  return started;
};

for (const [way, end] of [["crashed", crash], ["quit", quit]] as const) {
  test(`an agent the app ${way} on is told that the image and the audio of its last calls are gone`, async () => {
    const name = `media ${way}`;
    const seen = await continued(name, await end(await media_run(name), `media-${way}`));
    assert.equal(seen.some((message) => message.role === "user" && message.tool_images), false);
    const [look, listen, plain, ask] = tool_contents(seen).map(String);
    assert.ok(look?.startsWith(`${attached}\n`));
    assert.match(look ?? "", /no longer attached/);
    assert.match(listen ?? "", /^clip\.wav, heard below\n.*no longer attached/);
    assert.equal(plain, "plain result");
    assert.equal(ask, not_executed);
  });
}

test("an agent that was stopped normally keeps the image and the audio of its last calls", async () => {
  const started = await media_run("media stopped");
  cancel_agent(started.agent);
  await started.live.done;
  const seen = await continued("media stopped", started.agent);
  assert.deepEqual(tool_contents(seen), [attached, "clip.wav, heard below", "plain result", not_executed]);
  const carrier = seen.find((message) => message.role === "user" && message.tool_images);
  assert.ok(Array.isArray(carrier?.content));
  const [shot, image, clip] = carrier.content;
  assert.deepEqual([shot, image?.type, clip], [{ type: "text", text: "[shot]" }, "image_url", { type: "text", text: "[clip]" }]);
});
