import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeAbiParameters, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PAYMENT_CONTEXT_ABI } from "./preflight.js";
import { JsonRpcClient } from "./rpc.js";
import { parse53 } from "./tx53.js";
import { sendVoucherTransaction } from "./voucher-send.js";

const account = privateKeyToAccount(`0x${"02".repeat(32)}`);
const sponsor = "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3" as Address;
const book = "0x2222222222222222222222222222222222222222" as Address;
const sig = `0x${"ab".repeat(65)}` as Hex;
const yes = `0x${"0".repeat(63)}1` as Hex;
const no = `0x${"0".repeat(64)}` as Hex;

function fixture(result: Hex = yes, nonce = "0x0") {
  const calls: Array<{ method: string; params: unknown[] }> = [];
  const raws: Hex[] = [];
  const rpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      calls.push({ method, params });
      return (method === "eth_call" ? result : nonce) as T;
    },
    async sendRaw(raw: Hex, hash: Hex): Promise<Hex> { raws.push(raw); return hash; },
  } as unknown as JsonRpcClient;
  const input = { rpc, chainId: 688689, account, nonce: 0n,
    sponsor, to: book, data: "0x12345678" as Hex,
    sig, gasLimit: 400_000n, maxFeePerGas: 1_000_000_000n };
  return { input, calls, raws };
}

test("preflights exact signed context from K before sending raw 0x53", async () => {
  const { input, calls, raws } = fixture();
  await sendVoucherTransaction(input);
  assert.equal(raws.length, 1);
  const tx = parse53(raws[0]!);
  assert.equal(tx.payer.toLowerCase(), sponsor);
  assert.equal(tx.payerData, sig);
  const call = calls.find((item) => item.method === "eth_call")!.params[0] as {
    from: Address; to: Address; data: Hex; gas: Hex; maxFeePerGas: Hex;
  };
  assert.equal(call.from.toLowerCase(), account.address.toLowerCase());
  assert.equal(call.to.toLowerCase(), sponsor);
  assert.equal(BigInt(call.gas), tx.gasLimit);
  assert.equal(BigInt(call.maxFeePerGas), tx.maxFeePerGas);
  const [ctx] = decodeAbiParameters(PAYMENT_CONTEXT_ABI, `0x${call.data.slice(10)}`);
  assert.equal(ctx.nonce, tx.nonce);
  assert.equal(ctx.calls[0]?.data, tx.data);
  assert.equal(ctx.payerData, tx.payerData);
});

test("willPay false never broadcasts", async () => {
  const { input, raws } = fixture(no);
  await assert.rejects(sendVoucherTransaction(input), /VoucherSponsorWillPayFalse/);
  assert.equal(raws.length, 0);
});

test("malformed willPay output never broadcasts", async () => {
  const { input, raws } = fixture("0x1");
  await assert.rejects(sendVoucherTransaction(input), /VoucherSponsorWillPayFalse/);
  assert.equal(raws.length, 0);
});

test("nonce change after preflight never broadcasts", async () => {
  const { input, raws } = fixture(yes, "0x1");
  await assert.rejects(sendVoucherTransaction(input), /VoucherNonceChanged/);
  assert.equal(raws.length, 0);
});

test("invalid payerData is rejected before RPC or broadcast", async () => {
  const { input, calls, raws } = fixture();
  await assert.rejects(sendVoucherTransaction({ ...input, sig: "0x12" }), /InvalidVoucherSignature/);
  assert.equal(calls.length, 0);
  assert.equal(raws.length, 0);
});
