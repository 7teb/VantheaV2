import fs from "node:fs/promises";
import { message_attachments } from "../../../shared/chat.ts";
import type { ModelEntry } from "../../../shared/models.ts";
import { get_chat } from "../../chats/store.ts";
import { audio_facts, sniff_audio } from "../../media/audio.ts";
import { audio_capacity, audio_routes, capacity_text, type AudioCapacity } from "../../model/audio-limits.ts";
import { require_string } from "../browser/common.ts";
import { failed, guarded } from "../fs/common.ts";
import { define_tool, type ToolSpec } from "../types.ts";
import { view_target } from "../vision/view-target.ts";

const name = "listen_audio";

const parameters: ToolSpec["parameters"] = {
  type: "object",
  properties: {
    path: { type: "string", description: "Project-relative path, or an absolute path inside the project or of an attachment of this chat." },
  },
  required: ["path"],
  additionalProperties: false,
};

const deaf_text =
  "The model you run on cannot listen to audio here, so never call this tool. If the main agent or your lead told you to use it, say in your answer to them that your model cannot listen to audio. Only agents on a model that list_models marks with \"listens to audio\" can use it.";

const hearing = (model: ModelEntry): AudioCapacity | null => (model.audio ? audio_capacity(model) : null);

const listen_spec = (model: ModelEntry): ToolSpec => {
  const capacity = hearing(model);
  const description = capacity
    ? `Listen to an audio file yourself: a recording, speech, music or a sound in the project folder, or an attachment path from this chat. The audio comes back in the next message and you hear it as it is, not as a transcript. Your model takes ${capacity_text(capacity)}. Use it when you need to know what an audio file contains or how it sounds.`
    : `Listen to an audio file. Not for you: ${deaf_text}`;
  return { name, description, parameters };
};

const length_label = (seconds: number | null): string => {
  if (seconds === null) {
    return "length unknown";
  }
  const whole = Math.max(1, Math.round(seconds));
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`;
};

export const listen_audio_tool = define_tool<{ path: string }>({
  spec: { name, description: "Listen to an audio file.", parameters },
  spec_for: listen_spec,
  profiles: ["main", "plan", "explore", "worker"],
  concurrent: true,
  parse: (raw) => ({ path: require_string(raw, "path") }),
  run: (ctx, args) =>
    guarded(ctx, name, async () => {
      const capacity = hearing(ctx.model);
      if (!capacity) {
        return failed(`Nothing was played. ${deaf_text}`);
      }
      const attachments = (await get_chat(ctx.chat_id))?.messages.flatMap(message_attachments) ?? [];
      const target = await view_target(attachments, ctx, args.path);
      const takes = `${ctx.model.label} takes ${capacity_text(capacity)}`;
      const { size } = await fs.stat(target.file);
      if (size > capacity.max_file_bytes) {
        return failed(`${target.display} is ${Math.ceil(size / (1024 * 1024))} MB, which is too large. ${takes}.`);
      }
      const bytes = await fs.readFile(target.file);
      const format = sniff_audio(bytes);
      if (!format) {
        return failed(`${target.display} is not an audio file this tool knows. ${takes}.`);
      }
      const { seconds, video } = await audio_facts(bytes, format);
      if (video) {
        return failed(`${target.display} is a video. ${name} plays audio files only.`);
      }
      const encoded_bytes = Math.ceil(bytes.length / 3) * 4;
      if (!audio_routes(ctx.model, [{ format, seconds, encoded_bytes }], () => 0).length) {
        return failed(`${target.display} (${format.toUpperCase()}, ${length_label(seconds)}) cannot be played. ${takes}.`);
      }
      const facts = `${format.toUpperCase()}, ${length_label(seconds)}`;
      return {
        status: "done",
        text: `Audio ${target.display}, ${facts}. It is attached in the user message after this tool result.`,
        view: { kind: "text", text: target.display },
        audio: { bytes, format, seconds, label: `[${name} ${target.display}, ${facts}]` },
      };
    }),
});
