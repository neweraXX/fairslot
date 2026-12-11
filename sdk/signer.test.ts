import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { fromEip1193, fromLocalAccount, fromSignFunction, normalizeTypedData, signAndVerify, SignatureMismatch, UserRejected, Unauthorized, ChainNotAdded, type TypedData } from "./signer.js";

const account = privateKeyToAccount(`0x${"00".repeat(31)}01`);
const other = privateKeyToAccount(`0x${"00".repeat(31)}02`);
const typed = {
  domain: { name: "Signer test", version: "1", chainId: 688689 },
  types: { Action: [{ name: "amount", type: "uint256" }] },
  primaryType: "Action", message: { amount: 42n },
} as unknown as TypedData;

test("LocalAccount adapter signs and verifies against the original typed data", async () => {
  const signer = fromLocalAccount(account);
  const sig = await signAndVerify(signer, typed);
  assert.equal(sig.length, 132);
});

test("EIP-1193 adapter sends v4 JSON with decimal BigInt strings and domain fields", async () => {
  let sent: string | undefined;
  const signer = fromEip1193({ async request({ method, params }) {
    assert.equal(method, "eth_signTypedData_v4"); sent = String(params?.[1]);
    return account.signTypedData(typed as never);
  } }, account.address);
  await signAndVerify(signer, typed);
  const payload = JSON.parse(sent!);
  assert.equal(payload.message.amount, "42");
  assert.deepEqual(payload.types.EIP712Domain.map((field: { name: string }) => field.name), ["name", "version", "chainId"]);
});

test("Privy adapter receives a normalized typed-data payload", async () => {
  let normalized: Record<string, unknown> | undefined;
  const signer = fromSignFunction(account.address, async (value) => {
    normalized = value;
    return account.signTypedData(typed as never);
  });
  await signAndVerify(signer, typed);
  assert.equal((normalized!.message as { amount: string }).amount, "42");
});

test("normalizer converts nested bigint array values to decimal strings", () => {
  const result = normalizeTypedData({ ...typed, message: { amounts: [1n, 2n] } } as never);
  assert.deepEqual((result.message as { amounts: string[] }).amounts, ["1", "2"]);
});

test("EIP-1193 error 4001 maps to UserRejected", async () => {
  const signer = fromEip1193({ async request() { throw Object.assign(new Error("declined"), { code: 4001 }); } }, account.address);
  await assert.rejects(signer.signTypedData(typed), UserRejected);
});

test("EIP-1193 error 4100 maps to Unauthorized", async () => {
  const signer = fromEip1193({ async request() { throw Object.assign(new Error("permission"), { code: 4100 }); } }, account.address);
  await assert.rejects(signer.signTypedData(typed), Unauthorized);
});

test("EIP-1193 error 4902 maps to ChainNotAdded", async () => {
  const signer = fromEip1193({ async request() { throw Object.assign(new Error("missing chain"), { code: 4902 }); } }, account.address);
  await assert.rejects(signer.signTypedData(typed), ChainNotAdded);
});

test("signAndVerify rejects a valid signature from a different account", async () => {
  const signer = fromSignFunction(account.address, async () => other.signTypedData(typed as never));
  await assert.rejects(signAndVerify(signer, typed), SignatureMismatch);
});
