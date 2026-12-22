import fs from "node:fs/promises";
import path from "node:path";
import { parseBuffer } from "music-metadata";
import { resolve_media_file } from "./files.ts";

export const audio_mimes = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  ogg: "audio/ogg",
  webm: "audio/webm",
  aiff: "audio/aiff",
} as const;

export type AudioFormat = keyof typeof audio_mimes;

export type AudioFacts = { seconds: number | null; video: boolean };

const is_audio_format = (value: string): value is AudioFormat => Object.hasOwn(audio_mimes, value);

const text_at = (bytes: Uint8Array, start: number, length: number): string => Buffer.from(bytes.subarray(start, start + length)).toString("latin1");

export const sniff_audio = (bytes: Uint8Array): AudioFormat | null => {
  const head = text_at(bytes, 0, 4);
  const kind = text_at(bytes, 8, 4);
  if (head === "RIFF" && kind === "WAVE") {
    return "wav";
  }
  if (head === "FORM" && (kind === "AIFF" || kind === "AIFC")) {
    return "aiff";
  }
  if (head === "fLaC") {
    return "flac";
  }
  if (head === "OggS") {
    return "ogg";
  }
  if (text_at(bytes, 4, 4) === "ftyp") {
    return "m4a";
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "webm";
  }
  if (head.startsWith("ID3")) {
    return "mp3";
  }
  if (bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) {
    return null;
  }
  return (bytes[1] & 0xf6) === 0xf0 ? "aac" : "mp3";
};

export const audio_facts = async (bytes: Uint8Array, format: AudioFormat): Promise<AudioFacts> => {
  const { format: read } = await parseBuffer(bytes, { mimeType: audio_mimes[format], size: bytes.length }, { duration: true, skipCovers: true });
  const seconds = read.duration;
  return { seconds: typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : null, video: read.hasVideo === true };
};

export type StoredAudio = { data: string; format: AudioFormat };

export const read_stored_audio = async (id: string): Promise<StoredAudio> => {
  const format = path.extname(id).slice(1);
  if (!is_audio_format(format)) {
    throw new Error(`media file ${id} is not an audio file`);
  }
  return { data: (await fs.readFile(await resolve_media_file("attachment", id))).toString("base64"), format };
};
