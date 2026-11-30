import fs from "node:fs/promises";
import { storage_paths } from "../../storage/paths.ts";
import { as_record, as_string, type JsonRecord } from "../json.ts";

export type RequestShape = {
  bytes: number;
  model: string;
  keys: string[];
  reasoning: unknown;
  items: Record<string, number>;
  tools: number;
  unanswered_calls: number;
  orphan_outputs: number;
  duplicate_calls: number;
  interrupted_calls: number;
  images: number;
  image_bytes: number;
  largest_image_bytes: number;
  largest_item: { kind: string; bytes: number } | null;
};

const item_kind = (item: JsonRecord): string => {
  const type = as_string(item.type) || "untyped";
  return type === "message" ? `message:${as_string(item.role) || "none"}` : type;
};

const image_sizes = (item: JsonRecord): number[] =>
  Array.isArray(item.content)
    ? item.content
        .map((part) => as_record(part))
        .filter((part): part is JsonRecord => part?.type === "input_image")
        .map((part) => Buffer.byteLength(as_string(part.image_url)))
    : [];

export const request_shape = (body: string): RequestShape => {
  const parsed = as_record(JSON.parse(body)) ?? {};
  const input = (Array.isArray(parsed.input) ? parsed.input : []).map((item) => as_record(item) ?? {});
  const items: Record<string, number> = {};
  const calls = new Set<string>();
  const open = new Set<string>();
  const interrupted = new Set<string>();
  const images: number[] = [];
  let tools = 0;
  let orphan_outputs = 0;
  let duplicate_calls = 0;
  let largest_item: RequestShape["largest_item"] = null;
  for (const item of input) {
    const kind = item_kind(item);
    items[kind] = (items[kind] ?? 0) + 1;
    const bytes = Buffer.byteLength(JSON.stringify(item));
    if (!largest_item || bytes > largest_item.bytes) {
      largest_item = { kind, bytes };
    }
    images.push(...image_sizes(item));
    const call_id = as_string(item.call_id);
    if (item.type === "additional_tools" && Array.isArray(item.tools)) {
      tools += item.tools.length;
    }
    if (item.type === "message") {
      for (const id of open) {
        interrupted.add(id);
      }
    }
    if (item.type === "function_call") {
      duplicate_calls += calls.has(call_id) ? 1 : 0;
      calls.add(call_id);
      open.add(call_id);
    }
    if (item.type === "function_call_output") {
      orphan_outputs += calls.has(call_id) ? 0 : 1;
      open.delete(call_id);
    }
  }
  return {
    bytes: Buffer.byteLength(body),
    model: as_string(parsed.model),
    keys: Object.keys(parsed),
    reasoning: parsed.reasoning ?? null,
    items,
    tools,
    unanswered_calls: open.size,
    orphan_outputs,
    duplicate_calls,
    interrupted_calls: interrupted.size,
    images: images.length,
    image_bytes: images.reduce((sum, size) => sum + size, 0),
    largest_image_bytes: Math.max(0, ...images),
    largest_item,
  };
};

export const record_rejected_request = async (body: string, request_id: string): Promise<void> => {
  const id = request_id || "without id";
  try {
    const file = storage_paths().plan_errors;
    const line = JSON.stringify({ at: new Date().toISOString(), request_id, ...request_shape(body) });
    await fs.appendFile(file, `${line}\n`, "utf8");
    console.warn(`[plan] request ${id} was rejected without a reason, its shape is in ${file}`);
  } catch (error) {
    console.error(`[plan] recording the shape of rejected request ${id} in plan-errors.jsonl failed:`, error);
  }
};
