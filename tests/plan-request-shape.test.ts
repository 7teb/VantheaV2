import assert from "node:assert/strict";
import { test } from "node:test";
import { request_shape } from "../electron/model/plan/request-shape.ts";

const call = (call_id: string) => ({ type: "function_call", call_id, name: "read_file", arguments: "{}" });

const output = (call_id: string) => ({ type: "function_call_output", call_id, output: "ok" });

test("the shape of a rejected plan request counts items and finds broken call pairs without keeping content", () => {
  const image = "data:image/png;base64,AAAAAAAA";
  const body = JSON.stringify({
    model: "gpt-6.2-astra",
    store: false,
    reasoning: { effort: "xhigh", summary: "detailed" },
    input: [
      { type: "message", role: "developer", content: "secret system text" },
      { type: "additional_tools", role: "developer", tools: [{ name: "a" }, { name: "b" }] },
      { type: "message", role: "user", content: [{ type: "input_text", text: "look" }, { type: "input_image", image_url: image }] },
      call("a"),
      output("a"),
      call("b"),
      { type: "message", role: "user", content: "steer" },
      output("b"),
      call("c"),
      output("d"),
      call("a"),
      output("a"),
    ],
  });
  const shape = request_shape(body);
  assert.deepEqual(shape.items, { "message:developer": 1, additional_tools: 1, "message:user": 2, function_call: 4, function_call_output: 4 });
  assert.equal(shape.tools, 2);
  assert.equal(shape.unanswered_calls, 1);
  assert.equal(shape.orphan_outputs, 1);
  assert.equal(shape.duplicate_calls, 1);
  assert.equal(shape.interrupted_calls, 1);
  assert.equal(shape.images, 1);
  assert.equal(shape.largest_image_bytes, image.length);
  assert.deepEqual(shape.keys, ["model", "store", "reasoning", "input"]);
  assert.equal(shape.bytes, Buffer.byteLength(body));
  assert.doesNotMatch(JSON.stringify(shape), /secret system text|steer|AAAAAAAA/);
});
