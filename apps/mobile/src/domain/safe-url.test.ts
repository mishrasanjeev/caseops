import assert from "node:assert/strict";
import test from "node:test";

import { isSafeRecordKey, safeHttpsUrl } from "./safe-url.ts";

test("safeHttpsUrl accepts strict HTTPS URLs without credentials or backslashes", () => {
  assert.equal(
    safeHttpsUrl("https://www.indiacode.gov.in/handle/123456789/2263"),
    "https://www.indiacode.gov.in/handle/123456789/2263",
  );
  for (const bad of [
    "http://www.indiacode.gov.in/act",
    "javascript:alert(1)",
    "https://user:secret@example.com/act",
    "https://evil.example\\@trusted.example/act",
    "https://example.com/\nfoo",
    "tel:+911234567890",
    "",
    "   ",
    null,
    undefined,
  ]) {
    assert.equal(safeHttpsUrl(bad), null, `expected null for ${String(bad)}`);
  }
});

test("isSafeRecordKey blocks prototype pollution keys", () => {
  assert.equal(isSafeRecordKey("overruled"), true);
  assert.equal(isSafeRecordKey("__proto__"), false);
  assert.equal(isSafeRecordKey("constructor"), false);
  assert.equal(isSafeRecordKey("prototype"), false);
  assert.equal(isSafeRecordKey(""), false);
});
