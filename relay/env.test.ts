import assert from "node:assert/strict";
import test from "node:test";
import { parsePrivateKey } from "./env.js";

const key = `0x${"ab".repeat(32)}`;
test("accepts a clean key and tolerates a trailing newline, spaces, quotes or a missing 0x", () => {
  assert.equal(parsePrivateKey("K", key), key);
  assert.equal(parsePrivateKey("K", `${key}\n`), key);
  assert.equal(parsePrivateKey("K", `  ${key}  `), key);
  assert.equal(parsePrivateKey("K", `"${key}"`), key);
  assert.equal(parsePrivateKey("K", "ab".repeat(32)), key);
});
test("rejects bad keys with a clear message that does not contain the value", () => {
  const bad = "0xnot-a-key";
  assert.throws(() => parsePrivateKey("RELAY_PRIVATE_KEY", bad), (error: Error) =>
    error.message.includes("RELAY_PRIVATE_KEY must be a 32-byte hex key") && !error.message.includes(bad));
  assert.throws(() => parsePrivateKey("RELAY_PRIVATE_KEY", undefined), /Missing RELAY_PRIVATE_KEY/);
  assert.throws(() => parsePrivateKey("RELAY_PRIVATE_KEY", `0x${"ab".repeat(31)}`), /64 hex/);
});
