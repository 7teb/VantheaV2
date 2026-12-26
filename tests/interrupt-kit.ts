import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ModelEntry } from "../shared/models.ts";
import type { Settings } from "../shared/settings.ts";
import { live_run, live_runs } from "../electron/agents/live.ts";
import { set_agent_continuation, type AgentReport } from "../electron/agents/reports.ts";
import { deploy_agent, init_agents, type DeployRequest, type StartedRun } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { set_key_source } from "../electron/model/key.ts";
import { set_plan_source } from "../electron/model/plan/source.ts";
import { stream_plan_round } from "../electron/model/plan/stream.ts";
import { stream_round } from "../electron/model/stream.ts";
import { message_agent_tool } from "../electron/tools/agents/manage.ts";
import type { Tool, ToolContext, ToolResult } from "../electron/tools/types.ts";
import type { StreamFn } from "../electron/turn/session.ts";
import { call_item, completed, created, event, fake_source, item_done, message_item, plan_model, reasoning_item, text_delta } from "./plan-harness.ts";
import { body_of, chunk, model as router_model, type Frame } from "./model-stream-harness.ts";
import { tool_context } from "./peer-flow-kit.ts";
import { review_stub } from "./review-stub.ts";

export type Call = { id: string; name: string; args: Record<string, unknown> };

export type Route = {
  name: string;
  model: ModelEntry;
  thinking: (text: string) => Frame[];
  writing: (text: string) => Frame[];
  calls: (calls: Call[]) => Frame[];
  answer: (text: string) => Frame[];
};

export const hang: Frame = { hang: true };

export const routes: Route[] = [
  {
    name: "OpenRouter",
    model: { ...router_model, context_length: 1_000_000 },
    thinking: (text) => [{ data: chunk({ reasoning: text }) }, { data: chunk({ tool_calls: [{ index: 0, id: "half", type: "function", function: { name: "work", arguments: '{"st' } }] }) }],
    writing: (text) => [{ data: chunk({ content: text }) }],
    calls: (calls) => [
      { data: chunk({ tool_calls: calls.map((call, index) => ({ index, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } })) }) },
      { data: chunk({}, "tool_calls") },
      { data: "data: [DONE]\n\n" },
    ],
    answer: (text) => [{ data: chunk({ content: text }) }, { data: chunk({}, "stop") }, { data: "data: [DONE]\n\n" }],
  },
  {
    name: "ChatGPT plan",
    model: plan_model,
    thinking: (text) => [{ data: created() }, { data: event({ type: "response.reasoning_summary_text.delta", item_id: "rs_1", output_index: 0, summary_index: 0, delta: text }) }],
    writing: (text) => [{ data: created() }, { data: text_delta(text) }],
    calls: (calls) => [
      { data: created() },
      { data: item_done(0, reasoning_item("rs_1", "plan")) + calls.map((call, at) => item_done(at + 1, call_item(call.id, call.name, `fc_${at}`, JSON.stringify(call.args)))).join("") },
      { data: completed() },
    ],
    answer: (text) => [{ data: created() }, { data: text_delta(text) + item_done(0, message_item(text)) + completed() }],
  },
];

export type Server = { replies: Frame[][]; bodies: string[]; signals: AbortSignal[] };

export const reports: AgentReport[] = [];

export const tools: Tool[] = [];

export const servers = new Map<string, Server>();

let root = "";

export const project = () => path.join(root, "project");

export const wait_for = async (check: () => boolean, label: string) => {
  const deadline = Date.now() + 2500;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
};

const stream: StreamFn = (request, callbacks, signal) => {
  const prompt = String(request.messages.find((message) => message.role === "user")?.content);
  const server = servers.get(prompt);
  if (!server) {
    throw new Error(`no replies for ${prompt}`);
  }
  const fetch = async (_url: string, init: RequestInit) => {
    server.signals.push(init.signal as AbortSignal);
    server.bodies.push(JSON.stringify(request.messages));
    return new Response(body_of(server.replies[server.bodies.length - 1] ?? []), { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  return request.model.id === plan_model.id ? stream_plan_round(request, callbacks, signal, { fetch }) : stream_round(request, callbacks, signal, { fetch });
};

export const start_interrupt_kit = async (extra: Partial<Parameters<typeof init_agents>[0]> = {}): Promise<string> => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-interrupt-"));
  await fs.mkdir(project());
  set_key_source(() => "test-key");
  set_plan_source(fake_source().source);
  await init_agents({
    dir: path.join(root, "agents"),
    stream,
    resolve_tools: () => tools,
    side_model: async () => "",
    review_call: review_stub().call,
    models: async () => routes.map((route) => route.model),
    ...extra,
  });
  set_agent_continuation((notice) => {
    if (notice.kind === "report") {
      reports.push(notice.report);
    }
  });
  return root;
};

export const stop_interrupt_kit = async () => {
  const running = live_runs();
  running.forEach((live) => live.controller.abort());
  await Promise.all(running.map((live) => live.done));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
};

export const deploy = (prompt: string, model: ModelEntry, replies: Frame[][], over: Partial<DeployRequest> = {}): { run: StartedRun; server: Server } => {
  const server: Server = { replies, bodies: [], signals: [] };
  servers.set(prompt, server);
  const run = deploy_agent({
    chat_id: `chat-${prompt}`,
    parent_message_id: "parent",
    parent_call_id: "call",
    project_root: project(),
    user_request: "the user's request",
    mode: "auto",
    settings: { custom_instructions: "", web_search: { topic: "general" } } as Settings,
    prompt,
    name: "Worker",
    description: "works",
    topic: "",
    scope: [],
    profile: "worker",
    without_tools: [],
    effort: "high",
    model,
    ...over,
  });
  return { run, server };
};

export const send = (run: StartedRun, text: string, interrupt?: boolean): Promise<ToolResult> =>
  message_agent_tool.execute(tool_context(run.agent.chat_id, "main"), { agent_id: run.agent.agent_id, text, ...(interrupt === undefined ? {} : { interrupt }) });

export const steps_of = (run: StartedRun) => live_run(run.run.run_id)?.transcript.steps ?? [];

export const finished = async (run: StartedRun) => {
  await wait_for(() => reports.some((report) => report.run_id === run.run.run_id), "the report");
  return get_agent(run.agent.agent_id)?.runs.at(-1);
};

export const tool = (name: string, run: (ctx: ToolContext, args: Record<string, unknown>) => Promise<ToolResult>, concurrent = false): Tool => ({
  spec: { name, description: name, parameters: { type: "object", properties: {} } },
  profiles: ["main", "worker", "lead"],
  concurrent,
  available: () => true,
  execute: run,
});

export const until_stopped = (ctx: ToolContext): Promise<never> =>
  new Promise((_resolve, reject) => {
    const stop = () => reject(ctx.signal.reason);
    if (ctx.signal.aborted) {
      stop();
      return;
    }
    ctx.signal.addEventListener("abort", stop, { once: true });
  });
