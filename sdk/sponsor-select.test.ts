import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, parseAbi, type Address, type Hex } from "viem";
import { chooseSponsor, SPONSOR_WATER_GAS } from "./sponsor-select.js";

const registry = "0x3333333333333333333333333333333333333333" as Address;
const voucher = "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3" as Address;
const targeted = "0x4444444444444444444444444444444444444444" as Address;
const abi = parseAbi([
  "function lockedBalanceOf(address) view returns (uint256)",
  "function maxGasPriceOf(address) view returns (uint256)",
  "function withdrawalOf(address) view returns (uint256,uint256)",
]);

function setup() {
  const state = { locked: 22n * 10n ** 18n, price: 1_000_000_000n,
    baseFee: 1_000_000_000n, withdrawal: 0n, reads: 0 };
  const rpc = { async call<T>(method: string, params: unknown[]): Promise<T> {
    state.reads++;
    if (method === "eth_getBlockByNumber") return { baseFeePerGas: `0x${state.baseFee.toString(16)}` } as T;
    const data = (params[0] as { data: Hex }).data;
    const decoded = decodeFunctionData({ abi, data });
    const name = decoded.functionName;
    const result = name === "lockedBalanceOf" ? state.locked
      : name === "maxGasPriceOf" ? state.price : [state.withdrawal, 0n];
    return encodeFunctionResult({ abi, functionName: name, result: result as never }) as T;
  } };
  return { state, rpc, input: { rpc, registry, targetedSponsor: targeted,
    voucherSponsor: voucher, action: "book" as const } };
}

test("chooses voucher only with water level, headroom, gas price and no withdrawal", async () => {
  const { state, input } = setup();
  assert.equal((await chooseSponsor(input)).kind, "voucher");
  assert.equal((await chooseSponsor(input)).kind, "voucher");
  assert.equal(state.reads, 4, "cached for 30 seconds");
  for (const change of [
    { locked: SPONSOR_WATER_GAS * state.price + 20_000_000_000_000_000n - 1n },
    { baseFee: state.price + 1n }, { withdrawal: 1n },
  ]) {
    const fresh = setup(); Object.assign(fresh.state, change);
    assert.equal((await chooseSponsor(fresh.input)).kind, "targeted");
  }
});

test("disabled, claim and activation always use TargetedSponsor", async () => {
  const { input } = setup();
  assert.equal((await chooseSponsor({ ...input, voucherSponsor: undefined })).sponsor, targeted);
  assert.equal((await chooseSponsor({ ...input, action: "claim" })).sponsor, targeted);
  assert.equal((await chooseSponsor({ ...input, action: "activate" })).sponsor, targeted);
});
