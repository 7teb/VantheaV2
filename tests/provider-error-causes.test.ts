import assert from "node:assert/strict";
import { test } from "node:test";
import { classify_provider_error, is_retryable, network_error, parse_error_body } from "../electron/model/errors.ts";

const kind_of = (status: number, message: string, metadata: Record<string, unknown> = {}) => {
  const text = JSON.stringify({ error: { code: status, message, metadata } });
  return classify_provider_error(status, parse_error_body(text), text).kind;
};

test("a 403 is a refusal only when a filter or the model refused", () => {
  assert.equal(kind_of(403, "Forbidden"), "access");
  assert.equal(kind_of(403, "blocked by a guardrail", { error_type: "permission_denied" }), "access");
  assert.equal(kind_of(403, "flagged", { reasons: ["violence"] }), "policy");
  assert.equal(kind_of(403, "flagged", { error_type: "content_policy_violation" }), "policy");
  assert.equal(kind_of(403, "declined", { error_type: "refusal" }), "policy");
  assert.equal(kind_of(403, "limit", { limit_source: "openrouter_key_limit" }), "credits");
});

test("missing models, oversized, invalid and unexplained requests are told apart", () => {
  assert.equal(kind_of(404, "No endpoints found"), "not_found");
  assert.equal(kind_of(400, "gone", { error_type: "not_found" }), "not_found");
  assert.equal(kind_of(404, "image", { error_type: "image_not_found" }), "bad_request");
  assert.equal(kind_of(413, "Payload Too Large"), "too_large");
  assert.equal(kind_of(400, "a string is too long", { error_type: "string_too_long" }), "too_large");
  assert.equal(kind_of(400, "temperature must be a number"), "bad_request");
  assert.equal(kind_of(400, "Bad Request"), "unexplained");
  assert.equal(kind_of(400, "Bad Request", { raw: "tools[0] is invalid" }), "bad_request");
  assert.equal(classify_provider_error(400, null, "").kind, "unexplained");
});

test("no connection at all is not reported as an outage and is retried", () => {
  const offline = network_error(new Error("fetch failed"), "connect");
  assert.equal(offline.kind, "unreachable");
  assert.equal(is_retryable(offline), true);
  assert.equal(kind_of(503, "down"), "provider_unavailable");
});
