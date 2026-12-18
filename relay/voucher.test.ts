import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  concatHex, decodeFunctionData, encodeAbiParameters, encodeFunctionData, hashTypedData, keccak256, pad,
  parseAbi, recoverAddress, recoverTypedDataAddress, toBytes, toFunctionSelector, toHex,
  type AbiFunction, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { RelayEngine, type RelayAdapter } from "./engine.js";
import bookAbiJson from "../sdk/abi/FairSlotBook.json" with { type: "json" };
import { parseVoucherEnvironment } from "./env.js";
import { createRelayHttpServer } from "./http.js";
import { parseVoucherInput, VoucherFailure, VoucherService } from "./voucher.js";
import type { VoucherRpc } from "./voucher-rpc.js";

const key = `0x${"11".repeat(32)}` as Hex;
const relayKey = `0x${"22".repeat(32)}` as Hex;
const k = privateKeyToAccount(`0x${"33".repeat(32)}`).address;
const book = `0x${"44".repeat(20)}` as Address;
const sponsor = `0x${"55".repeat(20)}` as Address;
const signer = privateKeyToAccount(key).address;
const data = `0x${"ab".repeat(4)}` as Hex;
const input = { k, txNonce: 2n, to: book, data };
const names = ["used(address)", "spent(address)", "maxTxPerSender()", "maxBudgetPerSender()",
  "maxFeeCap()", "currentEpoch()", "allowed(bytes4)", "gasCap(bytes4)",
  "voucherSigner()", "book()", "paused()"];
const selectorName = new Map(names.map((name) => [keccak256(toBytes(name)).slice(0, 10), name.split("(")[0]!]));
const digestAbi = parseAbi(["function voucherDigest(address,uint64,uint64,uint256,address,bytes32,uint64) view returns (bytes32)"]);
const digestSelector = keccak256(toBytes("voucherDigest(address,uint64,uint64,uint256,address,bytes32,uint64)")).slice(0, 10);
const types = { Voucher: [
  { name: "sender", type: "address" }, { name: "txNonce", type: "uint64" },
  { name: "gasLimit", type: "uint64" }, { name: "maxFeePerGas", type: "uint256" },
  { name: "to", type: "address" }, { name: "dataHash", type: "bytes32" },
  { name: "epoch", type: "uint64" },
] } as const;

class FakeRpc implements VoucherRpc {
  used = 0n;
  spent = 0n;
  gasCap = 500_000n;
  estimate = 200_000n;
  feeCap = 1_000_000_000n;
  allowed = true;
  revert: string | undefined;
  simulations = 0;
  pendingNonce = 2n;
  async call<T>(method: string, params: unknown[]): Promise<T> {
    if (method === "eth_getTransactionCount") return toHex(this.pendingNonce) as T;
    const tx = params[0] as { to: Address; data: Hex; from?: Address };
    if (method === "eth_estimateGas") return toHex(this.estimate) as T;
    if (tx.to.toLowerCase() === book.toLowerCase()) {
      this.simulations += 1;
      assert.equal(tx.from, k);
      assert.equal(params[1], "latest");
      if (this.revert) {
        const error = new Error("execution reverted") as Error & { data: Hex };
        error.data = keccak256(toBytes(`${this.revert}()`)).slice(0, 10) as Hex;
        throw error;
      }
      return "0x" as T;
    }
    if (tx.data.slice(0, 10) === digestSelector) {
      const decoded = decodeFunctionData({ abi: digestAbi, data: tx.data });
      return contractDigest(decoded.args as [Address, bigint, bigint, bigint, Address, Hex, bigint]) as T;
    }
    const name = selectorName.get(tx.data.slice(0, 10));
    const value = name === "used" ? this.used : name === "spent" ? this.spent :
      name === "maxTxPerSender" ? 3n : name === "maxBudgetPerSender" ? 10n ** 18n :
      name === "maxFeeCap" ? this.feeCap : name === "currentEpoch" ? 7n :
      name === "allowed" ? this.allowed : name === "gasCap" ? this.gasCap :
      name === "voucherSigner" ? signer : name === "book" ? book :
      name === "paused" ? false : undefined;
    assert.notEqual(value, undefined);
    return (typeof value === "string" ? pad(value as Hex, { size: 32 }) :
      toHex(typeof value === "boolean" ? Number(value) : value!, { size: 32 })) as T;
  }
}

function contractDigest(args: [Address, bigint, bigint, bigint, Address, Hex, bigint]): Hex {
  const domain = keccak256(encodeAbiParameters([
    { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" },
    { type: "uint256" }, { type: "address" },
  ], [keccak256(toBytes("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")),
    keccak256(toBytes("FairSlotSponsor")), keccak256(toBytes("1")), 688689n, sponsor]));
  const struct = keccak256(encodeAbiParameters([
    { type: "bytes32" }, { type: "address" }, { type: "uint64" }, { type: "uint64" },
    { type: "uint256" }, { type: "address" }, { type: "bytes32" }, { type: "uint64" },
  ], [keccak256(toBytes("Voucher(address sender,uint64 txNonce,uint64 gasLimit,uint256 maxFeePerGas,address to,bytes32 dataHash,uint64 epoch)")),
    ...args]));
  return keccak256(concatHex(["0x1901", domain, struct]));
}

async function harness(context: TestContext, active = true, overrides: Record<string, unknown> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "voucher-test-"));
  const path = join(directory, "ledger.jsonl");
  if (active) await writeFile(path, JSON.stringify({ k, state: "confirmed", challenge: { nonce: "0x01", expiry: "0" } }) + "\n");
  const adapter: RelayAdapter = {
    async prepareOneWei() { throw new Error("unused"); }, async broadcast() { throw new Error("unused"); },
    async reconcile() { return "confirmed"; }, async balance() { return 10n ** 18n; },
  };
  const engine = new RelayEngine(path, 688689, adapter, 1n, 10n ** 18n);
  await engine.load();
  context.after(() => rm(directory, { recursive: true, force: true }));
  const rpc = new FakeRpc();
  const config = { sponsor, book, signerKey: key, chainId: 688689,
    dailyBudgetWei: 20_000_000_000_000_000n, maxFeeWei: 1_000_000_000n, ...overrides };
  return { engine, rpc, service: new VoucherService(engine, rpc, config) };
}

test("voucher is disabled without sponsor, and keys never enter errors", () => {
  assert.equal(parseVoucherEnvironment({}), undefined);
  assert.throws(() => parseVoucherEnvironment({ VOUCHER_SPONSOR: sponsor,
    VOUCHER_SIGNER_KEY: key, RELAY_PRIVATE_KEY: key }), (error: Error) => !error.message.includes(key));
  assert.throws(() => parseVoucherEnvironment({ VOUCHER_SPONSOR: sponsor,
    VOUCHER_SIGNER_KEY: "secret", RELAY_PRIVATE_KEY: relayKey }), (error: Error) => !error.message.includes("secret"));
});

test("strict voucher input and activation record", async (context) => {
  const { service } = await harness(context, false);
  await assert.rejects(service.issue(input), (error: VoucherFailure) => error.status === 403 && error.code === "NOT_ACTIVATED");
  for (const body of [{ ...input, txNonce: "-1" }, { ...input, txNonce: "18446744073709551616" },
    { ...input, data: "0xabc" }, { ...input, k: "bad" }]) {
    assert.throws(() => parseVoucherInput(body), /INVALID_VOUCHER/);
  }
  assert.equal(parseVoucherInput({ ...input, txNonce: "2" }).txNonce, 2n);
  assert.equal(parseVoucherInput({ ...input, txNonce: 2 }).txNonce, 2n);
  assert.throws(() => parseVoucherInput({ ...input, txNonce: "2", data: `0x${"aa".repeat(16_385)}` }),
    /INVALID_VOUCHER/);
});

test("a voucher is only issued for the sender's next nonce", async (context) => {
  const { service, rpc } = await harness(context);
  const valid = { ...input, data: validData() };
  rpc.pendingNonce = 5n;
  await assert.rejects(service.issue(valid), (error: VoucherFailure) => error.status === 409 && error.code === "NONCE_MISMATCH");
  assert.equal(rpc.simulations, 0);
  rpc.pendingNonce = 1n;
  await assert.rejects(service.issue(valid), (error: VoucherFailure) => error.code === "NONCE_MISMATCH");
  rpc.pendingNonce = 2n;
  assert.ok("sig" in await service.issue(valid));
});

test("wrong target, selector and on-chain allowlist are rejected", async (context) => {
  const { service, rpc } = await harness(context);
  await assert.rejects(service.issue({ ...input, to: sponsor }), /INVALID_TO/);
  await assert.rejects(service.issue(input), /INVALID_SELECTOR/);
  const valid = { ...input, data: validData() };
  rpc.allowed = false;
  await assert.rejects(service.issue(valid), /INVALID_SELECTOR/);
});

test("Book revert, gas cap, key quota and daily budget", async (context) => {
  const { service, rpc } = await harness(context, true, { dailyBudgetWei: 900_000_000_000_000n });
  const valid = { ...input, data: validData() };
  rpc.revert = "SlotTaken";
  assert.deepEqual(await service.issue(valid), { denied: "SlotTaken" });
  rpc.revert = undefined;
  rpc.estimate = 600_000n;
  assert.deepEqual(await service.issue(valid), { denied: "GAS_ABOVE_CAP" });
  rpc.estimate = 200_000n;
  rpc.used = 3n;
  await assert.rejects(service.issue(valid), /KEY_LIMIT/);
  rpc.used = 0n;
  const first = await service.issue(valid);
  assert.ok("sig" in first);
  rpc.pendingNonce = 3n;
  const second = await service.issue({ ...valid, txNonce: 3n });
  assert.ok("sig" in second);
  rpc.pendingNonce = 4n;
  await assert.rejects(service.issue({ ...valid, txNonce: 4n }), /DAILY_BUDGET/);
});

test("concurrent repeats return one voucher and reserve once", async (context) => {
  const { service, rpc } = await harness(context, true, { dailyBudgetWei: 500_000_000_000_000n });
  const valid = { ...input, data: validData() };
  const [first, repeat] = await Promise.all([service.issue(valid), service.issue(valid)]);
  assert.deepEqual(repeat, first);
  assert.equal(rpc.simulations, 1);
  await assert.rejects(service.issue({ ...valid, data: `${valid.data}00` as Hex }), /NONCE_CONFLICT/);
  rpc.pendingNonce = 3n;
  await assert.rejects(service.issue({ ...valid, txNonce: 3n }), /DAILY_BUDGET/);
});

test("max fee cap and remaining sender budget are checked on chain", async (context) => {
  const { service, rpc } = await harness(context);
  const valid = { ...input, data: validData() };
  rpc.feeCap = 999_999_999n;
  await assert.rejects(service.issue(valid), /SPONSOR_CONFIG_MISMATCH/);
  rpc.feeCap = 1_000_000_000n;
  rpc.spent = 999_900_000_000_000_000n;
  await assert.rejects(service.issue(valid), /KEY_LIMIT/);
});

test("book, cancel and rate selectors use the Book ABI", async (context) => {
  const { service, rpc } = await harness(context);
  for (const [index, name] of ["book", "cancel", "rate"].entries()) {
    rpc.pendingNonce = BigInt(index + 10);
    const entry = bookAbiJson.find((item) => item.type === "function" && item.name === name);
    assert.ok(entry);
    const result = await service.issue({ ...input, txNonce: BigInt(index + 10),
      data: toFunctionSelector(entry as AbiFunction) });
    assert.ok("sig" in result);
  }
});

test("signature recovers configured signer and matches sponsor voucherDigest", async (context) => {
  const { service, rpc } = await harness(context);
  const valid = { ...input, data: validData() };
  const result = await service.issue(valid);
  assert.ok("sig" in result);
  const message = { sender: k, txNonce: 2n, gasLimit: BigInt(result.gasLimit),
    maxFeePerGas: BigInt(result.maxFeePerGas), to: book, dataHash: keccak256(valid.data),
    epoch: BigInt(result.epoch) };
  const domain = { name: "FairSlotSponsor", version: "1", chainId: 688689, verifyingContract: sponsor } as const;
  assert.equal(await recoverTypedDataAddress({ domain, types, primaryType: "Voucher", message,
    signature: result.sig }), signer);
  const calldata = encodeFunctionData({ abi: digestAbi, functionName: "voucherDigest",
    args: [k, 2n, message.gasLimit, message.maxFeePerGas, book, message.dataHash, message.epoch] });
  const digest = await rpc.call<Hex>("eth_call", [{ to: sponsor, data: calldata }, "latest"]);
  assert.equal(digest, hashTypedData({ domain, types, primaryType: "Voucher", message }));
  assert.equal(await recoverAddress({ hash: digest, signature: result.sig }), signer);
});

test("HTTP voucher uses common security checks and separate IP/K limiter", async (context) => {
  const { engine, service } = await harness(context);
  const server = createRelayHttpServer(engine, { allowedHosts: new Set(["127.0.0.1"]),
    allowedOrigins: new Set(["https://app.example"]), bodyLimitBytes: 128,
    minuteLimit: 100, hourLimit: 100, dayLimit: 100, voucherIpMinuteLimit: 1,
    voucherKeyMinuteLimit: 1, voucher: service, disableCleanupTimer: true });
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  context.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const health = await (await fetch(`${base}/healthz`)).json() as { voucher: { enabled: boolean; sponsor: Address } };
  assert.deepEqual(health.voucher, { enabled: true, sponsor });
  const body = JSON.stringify({ ...input, txNonce: "2", data: validData() });
  const forbidden = await fetch(`${base}/voucher`, { method: "POST", headers: { origin: "https://evil.example" }, body });
  assert.equal(forbidden.status, 403);
  const first = await fetch(`${base}/voucher`, { method: "POST", headers: { origin: "https://app.example" }, body });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("access-control-allow-origin"), "https://app.example");
  const limited = await fetch(`${base}/voucher`, { method: "POST", body });
  assert.equal(limited.status, 429);
});

function validData(): Hex {
  const entry = bookAbiJson.find((item) => item.type === "function" && item.name === "cancel");
  assert.ok(entry);
  return toFunctionSelector(entry as AbiFunction);
}
