import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { AssistantMessage, ToolStep, UserMessage } from "../shared/chat.ts";
import type { ModelEntry } from "../shared/models.ts";
import { fit_audio, audio_left_out_text } from "../electron/context/audio.ts";
import { estimate_messages } from "../electron/context/usage.ts";
import { audio_facts, read_stored_audio, sniff_audio, type AudioFormat } from "../electron/media/audio.ts";
import { init_media, save_tool_audio } from "../electron/media/files.ts";
import { plan_models } from "../electron/billing/offered.ts";
import { plan_input } from "../electron/model/plan/input.ts";
import { round_body } from "../electron/model/stream.ts";
import type { ApiAudioPart, ApiMessage, ApiUserMessage } from "../electron/model/types.ts";
import { listen_audio_tool } from "../electron/tools/audio/listen.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { audio_part, carrier, without_media } from "../electron/turn/carriers.ts";
import { build_api_messages } from "../electron/turn/history.ts";
import { run_turn_loop } from "../electron/turn/loop.ts";
import { calls_of, scripted } from "./concurrent-kit.ts";
import { tool_model } from "./tool-model.ts";
import { harness } from "./turn-loop-harness.ts";

const gemini: ModelEntry = { ...tool_model, id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider_order: ["google-vertex/global", "google-ai-studio"], vision: true, audio: true };

const astra: ModelEntry = { ...tool_model, id: "openai/gpt-6.3-astra", label: "GPT 6.3 Astra", provider_order: ["openai"], vision: true, audio: true };

const claude: ModelEntry = { ...tool_model, id: "anthropic/claude-opus-5.5", label: "Claude Opus 5.5", provider_order: ["anthropic"], vision: true };

const listed_astra = { slug: "gpt-6.3-astra", display_name: "A", context_window: null, service_tiers: [], input_modalities: ["text", "image", "audio"] };

let root = "";

const wav = (seconds: number, rate = 8000): Buffer => {
  const data = Buffer.alloc(Math.round(seconds * rate), 0x80);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
};

const project_file = async (name: string, bytes: Uint8Array | string) => {
  await fs.writeFile(path.join(root, name), bytes);
  return name;
};

const listen = (model: ModelEntry, file: string) => {
  const ctx = { chat_id: "c", project_root: root, model, signal: new AbortController().signal } as unknown as ToolContext;
  return listen_audio_tool.execute(ctx, { path: file });
};

const part = (format: AudioFormat, seconds: number | null, bytes: number): ApiAudioPart => ({
  type: "input_audio",
  input_audio: { data: "A".repeat(bytes), format },
  seconds,
  tokens: 1,
});

const heard = (...parts: ApiAudioPart[]): ApiMessage[] => parts.map((audio) => ({ role: "user", tool_images: true, content: [{ type: "text", text: "[a]" }, audio] }));

const kinds = (messages: ApiMessage[]) => messages.map((message) => ((message as ApiUserMessage).content as { type: string }[])[1].type);

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-listen-"));
  await fs.mkdir(path.join(root, "attachments"));
  init_media({ attachments: path.join(root, "attachments"), images: path.join(root, "images") });
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

test("audio is told apart by its bytes and its length is read from the file", async () => {
  const start = (...bytes: number[]) => Buffer.from([...bytes, ...Array.from({ length: 12 }, () => 0)]);
  assert.equal(sniff_audio(wav(1)), "wav");
  assert.equal(sniff_audio(start(0x49, 0x44, 0x33)), "mp3");
  assert.equal(sniff_audio(start(0xff, 0xfb)), "mp3");
  assert.equal(sniff_audio(start(0xff, 0xf1)), "aac");
  assert.equal(sniff_audio(start(0x1a, 0x45, 0xdf, 0xa3)), "webm");
  assert.equal(sniff_audio(Buffer.from("OggS")), "ogg");
  assert.equal(sniff_audio(Buffer.from("fLaC")), "flac");
  assert.equal(sniff_audio(Buffer.from("0000ftypM4A ")), "m4a");
  assert.equal(sniff_audio(Buffer.from("plain text file")), null);
  assert.deepEqual(await audio_facts(wav(2.5), "wav"), { seconds: 2.5, video: false });
});

test("a model that can listen hears the file in the next request, and the chat keeps the recording", async () => {
  const file = await project_file("hello.wav", wav(3));
  const { stream, requests } = scripted(calls_of([["listen_audio", JSON.stringify({ path: file })]]));
  const h = harness(stream, [listen_audio_tool]);
  h.session.model = gemini;
  h.session.project_root = root;
  h.session.store_audio = save_tool_audio;
  await run_turn_loop(h.session, h.messages);

  const sent = requests[1].at(-1) as ApiUserMessage;
  assert.deepEqual(sent.content, [
    { type: "text", text: "[listen_audio hello.wav, WAV, 3 s]" },
    { type: "input_audio", input_audio: { data: wav(3).toString("base64"), format: "wav" }, seconds: 3, tokens: 96 },
  ]);
  const ended = h.events.find((event) => event.type === "tool_end");
  assert.ok(ended?.type === "tool_end" && ended.audio);
  assert.equal(ended.status, "done");
  assert.deepEqual(await read_stored_audio(ended.audio[0].id), { data: wav(3).toString("base64"), format: "wav" });
});

test("a model that cannot listen sees the tool with the order not to call it and to say so, and a call plays nothing", async () => {
  const file = await project_file("deaf.wav", wav(1));
  const spec = listen_audio_tool.spec_for?.(claude);
  assert.match(spec?.description ?? "", /cannot listen to audio here, so never call this tool/);
  assert.match(spec?.description ?? "", /told you to use it, say in your answer to them that your model cannot listen/);
  const result = await listen(claude, file);
  assert.equal(result.status, "failed");
  assert.equal(result.audio, undefined);
  assert.match(result.text, /Nothing was played/);
  assert.match(listen_audio_tool.spec_for?.(astra)?.description ?? "", /Your model takes WAV, MP3, M4A, OGG, WEBM, up to 20 minutes and 37 MB per file/);
});

test("each provider's own limits decide: Astra takes 20 minutes and no FLAC, Gemini takes both", async () => {
  const long = await project_file("long.wav", wav(21 * 60, 100));
  const flac = await project_file("song.flac", Buffer.concat([Buffer.from("fLaC"), Buffer.from([0x80, 0, 0, 34]), Buffer.from("1000100000000000000bb800f000000000", "hex"), Buffer.alloc(32)]));
  assert.match((await listen(astra, long)).text, /long\.wav \(WAV, 21 min 0 s\) cannot be played\. GPT 6\.3 Astra takes .*20 minutes/);
  assert.equal((await listen(gemini, long)).status, "done");
  assert.match((await listen(astra, flac)).text, /FLAC/);
  assert.equal((await listen(astra, flac)).status, "failed");
  const text = await project_file("notes.mp3", "this is not audio at all");
  assert.match((await listen(gemini, text)).text, /is not an audio file/);
});

test("a request keeps only recordings the provider takes together, drops the oldest first and leaves out routes that are too small", () => {
  const mib = 1024 * 1024;
  const astra_messages = heard(part("mp3", 60, 40 * mib), part("mp3", 60, 40 * mib), part("flac", 60, 100), part("mp3", 60, 40 * mib));
  assert.equal(fit_audio(astra_messages, astra, () => 0), astra);
  assert.deepEqual(kinds(astra_messages), ["text", "input_audio", "text", "input_audio"]);
  assert.deepEqual((astra_messages[0] as ApiUserMessage).content, [{ type: "text", text: "[a]" }, { type: "text", text: audio_left_out_text }]);

  const small = heard(part("wav", 3, 1000));
  assert.equal(fit_audio(small, gemini, () => 5000), gemini);
  const large = heard(part("mp3", 3600, 30_000_000));
  assert.deepEqual(fit_audio(large, gemini, () => 30_100_000).provider_order, ["google-vertex/global"]);
  assert.deepEqual(kinds(large), ["input_audio"]);
});

test("the sent request carries only the provider's audio fields, as raw base64, and no audio reaches the ChatGPT plan", () => {
  const stored = { data: "QUJD", format: "mp3" } as const;
  const messages: ApiMessage[] = [{ role: "system", content: "s" }, carrier([{ label: "[a.mp3]", audio: audio_part(astra, stored, 30) }])];
  const body = round_body({ model: astra, effort: "high", messages, tools: [] }) as { messages: ApiUserMessage[] };
  assert.deepEqual(body.messages[1].content, [{ type: "text", text: "[a.mp3]" }, { type: "input_audio", input_audio: { data: "QUJD", format: "mp3" } }]);
  assert.deepEqual(plan_input(messages, [])[1].content, [
    { type: "input_text", text: "[a.mp3]" },
    { type: "input_text", text: "The audio is not attached because the current model cannot listen to audio." },
  ]);
  assert.equal(estimate_messages([messages[1]]) - estimate_messages([{ role: "user", content: [{ type: "text", text: "[a.mp3]" }] }]), 300);
});

test("a later turn plays a kept recording again for a model that listens and only names it for one that does not", async () => {
  const id = await save_tool_audio(wav(2), "wav");
  const step: ToolStep = {
    id: "tool:c1",
    round: 0,
    kind: "tool",
    index: 0,
    call_id: "c1",
    name: "listen_audio",
    args: { path: "a.wav" },
    status: "done",
    progress: null,
    approval: null,
    view: null,
    error: null,
    result_text: "Audio a.wav",
    audio: [{ id, label: "[listen_audio a.wav]", seconds: 2 }],
    started_at: 1,
    ended_at: 2,
  };
  const user = (message_id: string): UserMessage => ({ id: message_id, role: "user", text: "go", attachments: [], origin: "user", created_at: "2026-12-12T10:00:00.000Z" });
  const answer = { id: "a1", role: "assistant", status: "done", steps: [step], reasoning_details: [], model: gemini.id, created_at: "2026-12-12T10:00:00.000Z", last_seq: 1, error: null, usage: null } as unknown as AssistantMessage;
  const replayed = async (model: ModelEntry) => {
    const messages = await build_api_messages({ system: "s", messages: [user("u1"), answer, user("u2")], summary: null, model, agent_tools: true } as Parameters<typeof build_api_messages>[0]);
    return (messages.find((message) => message.role === "user" && message.tool_images) as ApiUserMessage).content;
  };
  assert.deepEqual(await replayed(gemini), [
    { type: "text", text: "[listen_audio a.wav]" },
    { type: "input_audio", input_audio: { data: wav(2).toString("base64"), format: "wav" }, seconds: 2, tokens: 64 },
  ]);
  const note = [{ type: "text", text: "[listen_audio a.wav] The audio is not attached because the current model cannot listen to audio." }];
  assert.deepEqual(await replayed(claude), note);
  assert.deepEqual(await replayed(plan_models([astra], [listed_astra]).models[0]), note);
  const agent_context = without_media(heard(part("wav", 1, 10)), "input_audio");
  assert.deepEqual(kinds(agent_context), ["text"]);
});

test("a model the ChatGPT plan serves cannot listen, even when the account's model list names audio", () => {
  const [on_plan, beside_plan] = plan_models([astra, gemini], [listed_astra]).models;
  assert.equal(on_plan.audio, undefined);
  assert.equal(plan_models([astra], null).models[0].audio, undefined);
  assert.equal(beside_plan.audio, true);
  assert.match(listen_audio_tool.spec_for?.(on_plan)?.description ?? "", /never call this tool/);
});
