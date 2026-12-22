import type { ModelEntry } from "../../shared/models.ts";
import type { AudioFormat } from "../media/audio.ts";

export const not_heard_note = "The audio is not attached because the current model cannot listen to audio.";

export type AudioItem = { format: AudioFormat; seconds: number | null; encoded_bytes: number };

type AudioRow = {
  family: string;
  provider: string;
  formats: readonly AudioFormat[];
  max_files: number | null;
  max_seconds: number | null;
  max_total_seconds: number | null;
  max_encoded_bytes: number | null;
  max_total_bytes: number | null;
  max_body_bytes: number | null;
  tokens_per_second: number;
  sources: string[];
};

const mib = 1024 * 1024;

const rows: AudioRow[] = [
  {
    family: "google",
    provider: "google-vertex",
    formats: ["wav", "mp3", "m4a", "aac", "flac", "ogg", "webm"],
    max_files: 1000,
    max_seconds: null,
    max_total_seconds: 8.4 * 3600,
    max_encoded_bytes: 256_000_000,
    max_total_bytes: null,
    max_body_bytes: 500 * mib,
    tokens_per_second: 32,
    sources: [
      "https://docs.cloud.google.com/vertex-ai/generative-ai/docs/multimodal/audio-understanding",
      "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/4-hydrogen",
    ],
  },
  {
    family: "google",
    provider: "google-ai-studio",
    formats: ["wav", "mp3", "m4a", "aac", "flac", "ogg", "webm", "aiff"],
    max_files: null,
    max_seconds: null,
    max_total_seconds: 9.5 * 3600,
    max_encoded_bytes: null,
    max_total_bytes: null,
    max_body_bytes: 20_000_000,
    tokens_per_second: 32,
    sources: ["https://ai.google.dev/gemini-api/docs/audio"],
  },
  {
    family: "openai",
    provider: "openai",
    formats: ["wav", "mp3", "m4a", "ogg", "webm"],
    max_files: null,
    max_seconds: 20 * 60,
    max_total_seconds: null,
    max_encoded_bytes: 50 * mib - 64,
    max_total_bytes: 64 * mib,
    max_body_bytes: null,
    tokens_per_second: 10,
    sources: ["https://developers.openai.com/api/docs/guides/audio-understanding"],
  },
];

const first_segment = (value: string) => value.split("/")[0] ?? value;

const row_of = (model_id: string, route: string): AudioRow | null =>
  rows.find((row) => row.family === first_segment(model_id) && row.provider === first_segment(route)) ?? null;

const model_rows = (model: ModelEntry): AudioRow[] => model.provider_order.flatMap((route) => row_of(model.id, route) ?? []);

const within = (value: number, limit: number | null): boolean => limit === null || value <= limit;

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export const decoded_bytes = (encoded_bytes: number): number => Math.floor((encoded_bytes * 3) / 4);

const takes = (row: AudioRow, items: AudioItem[], body_bytes: () => number): boolean =>
  items.every((item) => row.formats.includes(item.format) && within(item.seconds ?? 0, row.max_seconds) && within(item.encoded_bytes, row.max_encoded_bytes)) &&
  within(items.length, row.max_files) &&
  within(sum(items.map((item) => item.seconds ?? 0)), row.max_total_seconds) &&
  within(sum(items.map((item) => decoded_bytes(item.encoded_bytes))), row.max_total_bytes) &&
  (row.max_body_bytes === null || (within(sum(items.map((item) => item.encoded_bytes)), row.max_body_bytes) && within(body_bytes(), row.max_body_bytes)));

export const audio_routes = (model: ModelEntry, items: AudioItem[], body_bytes: () => number): string[] =>
  model.provider_order.filter((route) => {
    const row = row_of(model.id, route);
    return row !== null && takes(row, items, body_bytes);
  });

const unknown_length_bytes_per_second = 4000;

export const audio_tokens = (model: ModelEntry, item: AudioItem): number => {
  const rate = Math.max(0, ...model_rows(model).map((row) => row.tokens_per_second));
  return Math.ceil((item.seconds ?? decoded_bytes(item.encoded_bytes) / unknown_length_bytes_per_second) * rate);
};

const length_text = (seconds: number): string => (seconds >= 2 * 3600 ? `${Number((seconds / 3600).toFixed(1))} hours` : `${Math.round(seconds / 60)} minutes`);

export type AudioCapacity = { formats: AudioFormat[]; max_seconds: number | null; max_file_bytes: number };

const row_file_bytes = (row: AudioRow): number => {
  const encoded = Math.min(row.max_encoded_bytes ?? Infinity, row.max_body_bytes ?? Infinity);
  return Math.min(decoded_bytes(encoded), row.max_total_bytes ?? Infinity);
};

export const audio_capacity = (model: ModelEntry): AudioCapacity | null => {
  const found = model_rows(model).sort((left, right) => row_file_bytes(right) - row_file_bytes(left));
  const roomiest = found[0];
  return roomiest
    ? {
        formats: [...new Set(found.flatMap((row) => row.formats))],
        max_seconds: roomiest.max_seconds ?? roomiest.max_total_seconds,
        max_file_bytes: row_file_bytes(roomiest),
      }
    : null;
};

export const capacity_text = (capacity: AudioCapacity): string => {
  const formats = capacity.formats.map((format) => format.toUpperCase()).join(", ");
  const length = capacity.max_seconds === null ? "" : `, up to ${length_text(capacity.max_seconds)}`;
  return `${formats}${length} and ${Math.floor(capacity.max_file_bytes / mib)} MB per file`;
};
