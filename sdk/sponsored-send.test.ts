import assert from "node:assert/strict";
import test from "node:test";
import { keccak256, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { JsonRpcClient } from "./rpc.js";
import { parse53 } from "./tx53.js";
import { sendSponsoredTransaction } from "./sponsored-send.js";

interface RequestBody {
  id: number;
  method: string;
  params: unknown[];
}

const account = privateKeyToAccount(`0x${"12".repeat(32)}`);
const target = "0x1111111111111111111111111111111111111111" as Address;
const payer = "0x2222222222222222222222222222222222222222" as Address;

function response(id: number, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }));
}

test("builds and broadcasts a fresh type-0x53 sponsored transaction", async () => {
  const calls: string[] = [];
  let rawSent: Hex | undefined;
  let appCalls = 0;
  const client = new JsonRpcClient("mock:", 100, 0, async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as RequestBody;
    calls.push(request.method);
    if (request.method === "eth_getTransactionCount") {
      return response(request.id, "0x1");
    }
    if (request.method === "eth_getBlockByNumber") {
      return response(request.id, { baseFeePerGas: "0x1" });
    }
    if (request.method === "eth_gasPrice") {
      return response(request.id, "0x2");
    }
    if (request.method === "eth_getBalance") {
      return response(request.id, "0x1");
    }
    if (request.method === "eth_call") {
      appCalls += 1;
      return response(
        request.id,
        appCalls === 1 ? "0x" : `0x${"0".repeat(63)}1`,
      );
    }
    if (request.method === "eth_estimateGas") {
      return response(request.id, "0x5208");
    }
    if (request.method === "eth_sendRawTransaction") {
      rawSent = request.params[0] as Hex;
      return response(request.id, keccak256(rawSent));
    }
    if (request.method === "eth_getTransactionReceipt") {
      return response(request.id, {
        transactionHash: keccak256(rawSent ?? "0x"),
      });
    }
    if (request.method === "eth_getTransactionByHash") {
      return response(request.id, null);
    }
    throw new Error(`UnexpectedRpc:${request.method}`);
  });

  const result = await sendSponsoredTransaction(
    {
      rpc: client,
      chainId: 688689,
      gasPriceCap: 10n,
      receiptTimeoutMs: 100,
    },
    account,
    payer,
    "0x1234",
    target,
    "0xabcd",
  );

  assert.ok(rawSent);
  const parsed = parse53(rawSent, 688689n);
  assert.equal(parsed.payer, payer);
  assert.equal(parsed.to, target);
  assert.equal(parsed.nonce, 1n);
  assert.equal(result.hash, keccak256(rawSent));
  assert.equal(result.preflight?.decision, "SEND");
  assert.equal(result.evidence.validity, "UNKNOWN");
  const sendIndex = calls.indexOf("eth_sendRawTransaction");
  assert.ok(sendIndex >= 0);
  assert.equal(calls[sendIndex + 1], "eth_getTransactionReceipt");
  assert.ok(calls.includes("eth_getTransactionByHash"));
});
