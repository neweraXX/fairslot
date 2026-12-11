import assert from "node:assert/strict";
import test from "node:test";
import { decodeAbiParameters, type Address, type Hex } from "viem";
import {
  PAYMENT_CONTEXT_ABI,
  assertPreflightFresh,
  preflight,
  type PreflightInput,
} from "./preflight.js";
import { JsonRpcClient } from "./rpc.js";

const sender = "0x0000000000000000000000000000000000000001" as Address;
const target = "0x0000000000000000000000000000000000000002" as Address;
const payer = "0x0000000000000000000000000000000000000003" as Address;
const input: PreflightInput = {
  from: sender,
  to: target,
  data: "0x12345678",
  value: 0n,
  chainId: 688689n,
  nonce: 9n,
  gasCeiling: 100_000n,
  maxFeePerGas: 2_000_000_000n,
  maxFeeCap: 3_000_000_000n,
  priorityFeePerGas: 0n,
  payer,
  payerData: "0xaabb",
};

interface MockConfig {
  balance?: Hex;
  nonce?: Hex;
  estimate?: Hex;
  appError?: string;
  sponsorError?: string;
  sponsorResult?: Hex;
}

function makeRpc(config: MockConfig = {}) {
  const calls: Array<{ method: string; params: unknown[] }> = [];
  const fetchMock: typeof fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as {
      id: number;
      method: string;
      params: unknown[];
    };
    calls.push({ method: request.method, params: request.params });
    const tx = request.params[0] as { to?: string } | undefined;
    let result: unknown;
    let error: { code: number; message: string } | undefined;

    switch (request.method) {
      case "eth_getBalance":
        result = config.balance ?? "0x1";
        break;
      case "eth_getTransactionCount":
        result = config.nonce ?? "0x0";
        break;
      case "eth_estimateGas":
        result = config.estimate ?? "0x5208";
        break;
      case "eth_call":
        if (tx?.to?.toLowerCase() === payer.toLowerCase()) {
          if (config.sponsorError) {
            error = { code: 3, message: config.sponsorError };
          } else {
            result = config.sponsorResult ?? `0x${"00".repeat(31)}01`;
          }
        } else if (config.appError) {
          error = { code: 3, message: config.appError };
        } else {
          result = "0x";
        }
        break;
      default:
        throw new Error(`Unexpected method ${request.method}`);
    }

    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: request.id,
        ...(error ? { error } : { result }),
      }),
      { status: 200 },
    );
  };

  return {
    rpc: new JsonRpcClient("http://mock.invalid", 100, 0, fetchMock),
    calls,
  };
}

test("sends a reproducible SEND decision and 20% gas margin", async () => {
  const { rpc } = makeRpc();
  const result = await preflight(rpc, input);
  assert.equal(result.decision, "SEND");
  assert.equal(result.gasLimit, 25_200n);
  assert.equal(result.kit120GasLimit, 25_200n);
  assert.equal(result.quotaReservedWei, 50_400_000_000_000n);
  assert.match(result.gasBufferReason, /20%/);
});

test("blocks a sender with zero balance and nonce", async () => {
  const { rpc } = makeRpc({ balance: "0x0", nonce: "0x0" });
  const result = await preflight(rpc, input);
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.reasons.includes("SenderAccountNotActivated"));
});

test("accepts an existing sender with zero balance and positive nonce", async () => {
  const { rpc } = makeRpc({ balance: "0x0", nonce: "0x1" });
  const result = await preflight(rpc, input);
  assert.ok(!result.reasons.includes("SenderAccountNotActivated"));
});

test("blocks a max fee over the configured cap", async () => {
  const { rpc } = makeRpc();
  const result = await preflight(rpc, {
    ...input,
    maxFeePerGas: 4_000_000_000n,
  });
  assert.ok(result.reasons.includes("MaxFeeAboveCap"));
});

test("blocks when the app call reverts", async () => {
  const { rpc } = makeRpc({ appError: "AppRevert" });
  const result = await preflight(rpc, input);
  assert.ok(
    result.reasons.some((reason) =>
      reason.startsWith("AppCallOrEstimateFailed:"),
    ),
  );
});

test("blocks when willPay returns false", async () => {
  const { rpc } = makeRpc({ sponsorResult: `0x${"00".repeat(32)}` });
  const result = await preflight(rpc, input);
  assert.ok(result.reasons.includes("SponsorWillPayFalse"));
});

test("blocks when willPay reverts", async () => {
  const { rpc } = makeRpc({ sponsorError: "QuotaExceeded" });
  const result = await preflight(rpc, input);
  assert.ok(
    result.reasons.some((reason) => reason.startsWith("SponsorWillPayFailed:")),
  );
});

test("caps the selected gas limit at the requested ceiling", async () => {
  const { rpc } = makeRpc({ estimate: "0x20000" });
  const result = await preflight(rpc, { ...input, gasCeiling: 50_000n });
  assert.equal(result.gasLimit, 50_000n);
  assert.ok(result.reasons.includes("GasLimitAboveCeiling"));
});

test("builds PaymentContext with the required eight fields", async () => {
  const { rpc, calls } = makeRpc();
  await preflight(rpc, input);
  const sponsorCall = calls.find((call) => {
    if (call.method !== "eth_call") return false;
    const tx = call.params[0] as { to?: string; data?: string };
    return (
      tx.to?.toLowerCase() === payer.toLowerCase() &&
      tx.data?.startsWith("0x1e0cf379")
    );
  });
  assert.ok(sponsorCall);
  const tx = sponsorCall.params[0] as { from: string; data: Hex };
  assert.equal(tx.from, sender);
  const [context] = decodeAbiParameters(
    PAYMENT_CONTEXT_ABI,
    `0x${tx.data.slice(10)}`,
  );
  assert.deepEqual(Object.keys(context), [
    "chainId",
    "sender",
    "nonce",
    "gasLimit",
    "maxFeePerGas",
    "effectivePriorityFeePerGas",
    "calls",
    "payerData",
  ]);
  assert.equal(context.chainId, input.chainId);
  assert.equal(context.sender.toLowerCase(), sender.toLowerCase());
  assert.equal(context.nonce, input.nonce);
  assert.equal(context.gasLimit, 25_200n);
  assert.equal(context.payerData, input.payerData);
  assert.equal(context.calls.length, 1);
});

test("rejects willPay true encoded as a noncanonical short value", async () => {
  const { rpc } = makeRpc({ sponsorResult: "0x01" });
  const result = await preflight(rpc, input);
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.reasons.includes("SponsorWillPayFalse"));
});

test("rejects willPay values with nonzero high bytes", async () => {
  const { rpc } = makeRpc({ sponsorResult: `0x${"01"}${"00".repeat(30)}01` });
  const result = await preflight(rpc, input);
  assert.ok(result.reasons.includes("SponsorWillPayFalse"));
});

test("blocks when caller-supplied calls differ from the signed transaction", async () => {
  const { rpc } = makeRpc();
  const result = await preflight(rpc, { ...input, calls: [{ to: payer, value: 0n, data: "0x" }] });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.reasons.some((reason) => reason.includes("PaymentCallsMismatch")));
});

test("preflight freshness rejects a changed max fee", async () => {
  const { rpc } = makeRpc();
  const result = await preflight(rpc, input);
  assert.throws(() => assertPreflightFresh(result, { gasLimit: result.gasLimit, maxFeePerGas: result.maxFeePerGas + 1n, maxPriorityFeePerGas: input.priorityFeePerGas }), /PreflightStale/);
});

test("preflight freshness rejects a changed gas limit", async () => {
  const { rpc } = makeRpc();
  const result = await preflight(rpc, input);
  assert.throws(() => assertPreflightFresh(result, { gasLimit: result.gasLimit + 1n, maxFeePerGas: result.maxFeePerGas, maxPriorityFeePerGas: input.priorityFeePerGas }), /PreflightStale/);
});

test("preflight freshness rejects a changed priority fee", async () => {
  const { rpc } = makeRpc();
  const result = await preflight(rpc, input);
  assert.throws(() => assertPreflightFresh(result, { gasLimit: result.gasLimit, maxFeePerGas: result.maxFeePerGas, maxPriorityFeePerGas: 1n }), /PreflightStale/);
});
