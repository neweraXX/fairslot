import assert from "node:assert/strict";
import { test } from "node:test";
import { maxFeeFromBaseFee, quoteFees } from "./fees.js";
import type { JsonRpcClient } from "./rpc.js";

const gwei = 1_000_000_000n;

test("maxFee is twice the base fee when under the cap", () => {
  assert.equal(maxFeeFromBaseFee(1n * gwei, 10n * gwei), 2n * gwei);
});

test("maxFee is clamped to the cap", () => {
  assert.equal(maxFeeFromBaseFee(6n * gwei, 10n * gwei), 10n * gwei);
});

test("base fee above the cap is refused", () => {
  assert.throws(() => maxFeeFromBaseFee(11n * gwei, 10n * gwei), /BaseFeeAboveCap/);
});

test("missing base fee is refused instead of guessed", () => {
  assert.throws(() => maxFeeFromBaseFee(0n, 10n * gwei), /BaseFeeUnavailable/);
});

test("quoteFees uses the block base fee, not eth_gasPrice", async () => {
  const rpc = {
    async call(method: string) {
      if (method === "eth_getBlockByNumber") return { baseFeePerGas: "0x3b9aca00" };
      if (method === "eth_gasPrice") return "0x2540be400";
      throw new Error(`unexpected ${method}`);
    },
  } as unknown as JsonRpcClient;
  const quote = await quoteFees(rpc, 10n * gwei);
  assert.equal(quote.baseFeePerGas, 1n * gwei);
  assert.equal(quote.maxFeePerGas, 2n * gwei);
  assert.equal(quote.rpcSuggestedGasPrice, 10n * gwei);
});
