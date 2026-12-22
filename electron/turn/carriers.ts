import type { ModelEntry } from "../../shared/models.ts";
import type { StoredAudio } from "../media/audio.ts";
import { audio_tokens, not_heard_note } from "../model/audio-limits.ts";
import type { ApiAudioPart, ApiContentPart, ApiMessage, ApiUserMessage } from "../model/types.ts";

export type CarrierImage = { label: string; url: string } | { label: string; note: string };

export type CarrierAudio = { label: string; audio: ApiAudioPart };

export type CarrierItem = CarrierImage | CarrierAudio;

export const not_shown_note = "The image is not shown because the current model does not take images.";

export const unreadable_note = "The image could not be read from disk.";

export const unreadable_audio_note = "The audio could not be read from disk.";

export const image_url = (bytes: Buffer, mime: string) => `data:${mime};base64,${bytes.toString("base64")}`;

export const audio_part = (model: ModelEntry, { data, format }: StoredAudio, seconds: number | null): ApiAudioPart => ({
  type: "input_audio",
  input_audio: { data, format },
  seconds,
  tokens: audio_tokens(model, { format, seconds, encoded_bytes: data.length }),
});

const carrier_parts = (item: CarrierItem): ApiContentPart[] => {
  if ("url" in item) {
    return [
      { type: "text", text: item.label },
      { type: "image_url", image_url: { url: item.url } },
    ];
  }
  return "audio" in item ? [{ type: "text", text: item.label }, item.audio] : [{ type: "text", text: `${item.label} ${item.note}` }];
};

export const carrier = (items: CarrierItem[]): ApiUserMessage => ({ role: "user", tool_images: true, content: items.flatMap(carrier_parts) });

const media_notes = { image_url: not_shown_note, input_audio: not_heard_note };

export const without_media = (messages: ApiMessage[], kind: keyof typeof media_notes): ApiMessage[] =>
  messages.map((message) => {
    if (message.role !== "user" || !Array.isArray(message.content) || !message.content.some((part) => part.type === kind)) {
      return message;
    }
    return { ...message, content: message.content.map((part): ApiContentPart => (part.type === kind ? { type: "text", text: media_notes[kind] } : part)) };
  });
