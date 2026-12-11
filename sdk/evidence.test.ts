import assert from "node:assert/strict";
import test from "node:test";
import { keccak256, type Address, type Hex } from "viem";
import { buildEvidence, makeEvidence } from "./evidence.js";
import { JsonRpcClient } from "./rpc.js";

const hash = `0x${"aa".repeat(32)}` as Hex;
const blockHash = `0x${"bb".repeat(32)}` as Hex;
const from = "0x0000000000000000000000000000000000000001" as Address;
const to = "0x0000000000000000000000000000000000000002" as Address;
const payer = "0x0000000000000000000000000000000000000003" as Address;
const deployedCode = "0x6001600055" as Hex;

interface MockOptions {
  status?: Hex;
  beforeBalance?: Hex;
  afterBalance?: Hex;
  balanceError?: boolean;
  receiptMissing?: boolean;
}

function mockRpc(options: MockOptions = {}) {
  const requests: Array<{ method: string; params: unknown[] }> = [];
  const fetchMock: typeof fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as {
      id: number;
      method: string;
      params: unknown[];
    };
    requests.push({ method: request.method, params: request.params });
    let result: unknown = null;

    switch (request.method) {
      case "eth_getTransactionByHash":
        result = {
          hash,
          blockNumber: "0x10",
          blockHash,
          type: "0x53",
          from,
          to,
          payer,
          gas: "0x5208",
          maxFeePerGas: "0x3b9aca00",
        };
        break;
      case "eth_getTransactionReceipt":
        result = options.receiptMissing
          ? null
          : {
              transactionHash: hash,
              blockNumber: "0x10",
              blockHash,
              status: options.status ?? "0x1",
              gasUsed: "0x5000",
              effectiveGasPrice: "0x3b9aca00",
            };
        break;
      case "eth_getBalance":
        if (options.balanceError) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: request.id,
              error: { code: -32000, message: "historical state unavailable" },
            }),
          );
        }
        result =
          request.params[1] === "0xf"
            ? (options.beforeBalance ?? "0x100000")
            : (options.afterBalance ?? "0x100000");
        break;
      case "eth_getCode":
        result = deployedCode;
        break;
      default:
        throw new Error(`Unexpected method ${request.method}`);
    }
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: request.id, result }),
    );
  };
  return {
    rpc: new JsonRpcClient("http://mock.invalid", 100, 0, fetchMock),
    requests,
  };
}

test("computes fee and reserved quota from a successful fixture-like receipt", async () => {
  const { rpc } = mockRpc();
  const evidence = await buildEvidence(rpc, hash, { decision: "SEND" });
  assert.equal(evidence.classifier, "SUCCESS");
  assert.equal(evidence.feeWei, (20_480n * 1_000_000_000n).toString());
  assert.equal(
    evidence.quotaReservedWei,
    (21_000n * 1_000_000_000n).toString(),
  );
  assert.equal(evidence.codeHash, keccak256(deployedCode));
  assert.deepEqual(evidence.preflight, { decision: "SEND" });
});

test("loads sender balance at block minus one and at inclusion block", async () => {
  const { rpc, requests } = mockRpc({
    beforeBalance: "0x20",
    afterBalance: "0x10",
  });
  const evidence = await buildEvidence(rpc, hash);
  const balanceCalls = requests.filter(
    (request) => request.method === "eth_getBalance",
  );
  assert.deepEqual(
    balanceCalls.map((request) => request.params[1]),
    ["0xf", "0x10"],
  );
  assert.equal(evidence.senderBalanceBefore, "32");
  assert.equal(evidence.senderBalanceAfter, "16");
});

test("does not claim sponsor decline without nonce and block transaction evidence", async () => {
  const fee = 20_480n * 1_000_000_000n;
  const before = fee + 1_000_000n;
  const { rpc } = mockRpc({
    status: "0x0",
    beforeBalance: `0x${before.toString(16)}`,
    afterBalance: "0xf4240",
  });
  const evidence = await buildEvidence(rpc, hash);
  assert.equal(evidence.classifier, "UNKNOWN");
});

test("does not claim sponsor approval from payer field alone", async () => {
  const { rpc } = mockRpc({ status: "0x0" });
  const evidence = await buildEvidence(rpc, hash);
  assert.equal(evidence.classifier, "UNKNOWN");
});

test("keeps fee attribution unknown without historical balances", async () => {
  const { rpc } = mockRpc({ status: "0x0", balanceError: true });
  const evidence = await buildEvidence(rpc, hash);
  assert.equal(evidence.classifier, "UNKNOWN");
  assert.equal(evidence.senderBalanceBefore, null);
  assert.equal(evidence.senderBalanceAfter, null);
});

test("returns null snapshot fields when transaction has no receipt", async () => {
  const { rpc } = mockRpc({ receiptMissing: true });
  const evidence = await buildEvidence(rpc, hash);
  assert.equal(evidence.ownerBalanceBefore, null);
  assert.equal(evidence.validity, "UNKNOWN");
});

test("makeEvidence uses decimal wei strings for derived values", () => {
  const evidence = makeEvidence({
    hash,
    blockNumber: "16",
    blockHash,
    type: "0x53",
    status: 1,
    from,
    to,
    payer,
    gasUsed: "21000",
    gasLimit: "25200",
    effectiveGasPrice: "1000000000",
    senderBalanceBefore: "100",
    senderBalanceAfter: "100",
    codeHash: keccak256(deployedCode),
    classifier: "SUCCESS",
    classifierReason: "test vector",
    maxFeePerGas: 2_000_000_000n,
  });
  assert.equal(evidence.feeWei, "21000000000000");
  assert.equal(evidence.quotaReservedWei, "50400000000000");
});
