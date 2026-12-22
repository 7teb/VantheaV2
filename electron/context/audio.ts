import type { ModelEntry } from "../../shared/models.ts";
import { audio_routes, type AudioItem } from "../model/audio-limits.ts";
import type { ApiAudioPart, ApiContentPart, ApiMessage } from "../model/types.ts";

export const audio_left_out_text = "[Audio not sent: the provider of this model does not take it in this request, because of its format, its length or the size of all recordings together.]";

type AudioSlot = { content: ApiContentPart[]; at: number; part: ApiAudioPart };

const audio_slots = (messages: ApiMessage[]): AudioSlot[] =>
  messages.flatMap((message) => {
    const content = message.role === "user" && Array.isArray(message.content) ? message.content : [];
    return content.flatMap((part, at) => (part.type === "input_audio" ? [{ content, at, part }] : []));
  });

const item_of = ({ part }: AudioSlot): AudioItem => ({ format: part.input_audio.format, seconds: part.seconds, encoded_bytes: part.input_audio.data.length });

export const fit_audio = (messages: ApiMessage[], model: ModelEntry, body_bytes: () => number): ModelEntry => {
  const slots = audio_slots(messages);
  while (slots.length) {
    const alone = slots.findIndex((slot) => !audio_routes(model, [item_of(slot)], () => 0).length);
    const routes = alone < 0 ? audio_routes(model, slots.map(item_of), body_bytes) : [];
    if (routes.length) {
      return routes.length === model.provider_order.length ? model : { ...model, provider_order: routes };
    }
    const [dropped] = slots.splice(Math.max(alone, 0), 1);
    dropped.content[dropped.at] = { type: "text", text: audio_left_out_text };
  }
  return model;
};
