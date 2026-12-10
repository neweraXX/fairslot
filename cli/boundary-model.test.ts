import assert from "node:assert/strict";
import test from "node:test";
import { buildBoundaryDryRun } from "./boundary-model.js";

test("boundary dry-run reports the sponsor-paid app revert and preserves customer funds", () => {
  const [onChain] = buildBoundaryDryRun();
  assert.equal(onChain?.classification, "APPROVED_APP_REVERT");
  assert.equal(onChain?.customerLossWei, "0");
  assert.equal(onChain?.transactionSent, false);
});

test("boundary dry-run preflight blocks both Atlantic boundary conditions", () => {
  const [, preflight] = buildBoundaryDryRun();
  assert.equal(preflight?.decision, "BLOCK");
  assert.deepEqual(preflight?.reasons, [
    "SenderAccountNotActivated",
    "GasLimitAboveSponsorCap",
  ]);
  assert.equal(preflight?.transactionSent, false);
});
