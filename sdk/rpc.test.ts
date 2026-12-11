import assert from "node:assert/strict";
import test from "node:test";
import { keccak256, type Hex } from "viem";
import { JsonRpcClient } from "./rpc.js";

type Request = { id: number; method: string; params: unknown[] };

function reply(id: number, result: unknown, status = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status,
  });
}

function errorReply(id: number, code: number, message: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      error: { code, message },
    }),
    { status: 200 },
  );
}

function requestOf(init: RequestInit | undefined): Request {
  return JSON.parse(String(init?.body)) as Request;
}

test("retries a transient read request until it succeeds", async () => {
  let attempts = 0;
  const client = new JsonRpcClient("mock:", 100, 2, async (_url, init) => {
    attempts += 1;
    const request = requestOf(init);
    return attempts < 3
      ? new Response("temporary failure", { status: 503 })
      : reply(request.id, "0x12");
  });
  assert.equal(await client.call("eth_blockNumber"), "0x12");
  assert.equal(attempts, 3);
});

test("does not retry a deterministic JSON-RPC error", async () => {
  let attempts = 0;
  const client = new JsonRpcClient("mock:", 100, 3, async (_url, init) => {
    attempts += 1;
    const request = requestOf(init);
    return errorReply(request.id, 80004, "sender account is missing");
  });
  await assert.rejects(client.call("eth_call"), /sender account is missing/);
  assert.equal(attempts, 1);
});

test("does not retry a raw transaction broadcast error", async () => {
  let attempts = 0;
  const client = new JsonRpcClient("mock:", 100, 5, async (_url, init) => {
    attempts += 1;
    const request = requestOf(init);
    return errorReply(request.id, -32000, "bad signature");
  });
  await assert.rejects(
    client.call("eth_sendRawTransaction", ["0x53c0"], false),
    /bad signature/,
  );
  assert.equal(attempts, 1);
});

test("returns expected hash after a send timeout when the hash is found", async () => {
  const methods: string[] = [];
  const hash = keccak256("0x53c0");
  const client = new JsonRpcClient("mock:", 100, 1, async (_url, init) => {
    const request = requestOf(init);
    methods.push(request.method);
    if (request.method === "eth_sendRawTransaction") {
      throw new DOMException("timeout", "AbortError");
    }
    return reply(request.id, { hash });
  });
  assert.equal(await client.sendRaw("0x53c0", hash, "0xabc", 1n), hash);
  assert.deepEqual(methods, [
    "eth_sendRawTransaction",
    "eth_getTransactionByHash",
  ]);
});

test("does not resend after timeout when the sender nonce has advanced", async () => {
  const methods: string[] = [];
  const hash = keccak256("0x53c0");
  const client = new JsonRpcClient("mock:", 100, 1, async (_url, init) => {
    const request = requestOf(init);
    methods.push(request.method);
    if (request.method === "eth_sendRawTransaction") {
      throw new DOMException("timeout", "AbortError");
    }
    if (request.method === "eth_getTransactionByHash") {
      return reply(request.id, null);
    }
    return reply(request.id, "0x3");
  });
  await assert.rejects(
    client.sendRaw("0x53c0", hash, "0xabc", 2n),
    /nonce advanced/,
  );
  assert.deepEqual(methods, [
    "eth_sendRawTransaction",
    "eth_getTransactionByHash",
    "eth_getTransactionCount",
  ]);
});

test("requires manual inspection after timeout when hash and nonce are unchanged", async () => {
  const hash = keccak256("0x53c0");
  const client = new JsonRpcClient("mock:", 100, 1, async (_url, init) => {
    const request = requestOf(init);
    if (request.method === "eth_sendRawTransaction") {
      throw new DOMException("timeout", "AbortError");
    }
    return reply(
      request.id,
      request.method === "eth_getTransactionByHash" ? null : "0x2",
    );
  });
  await assert.rejects(
    client.sendRaw("0x53c0", hash, "0xabc", 2n),
    /inspect before retry/,
  );
});

test("read retries are limited to the configured attempt count", async () => {
  let attempts = 0;
  const client = new JsonRpcClient("mock:", 100, 1, async () => {
    attempts += 1;
    throw new Error("network unavailable");
  });
  await assert.rejects(client.call("eth_getBalance"));
  assert.equal(attempts, 2);
});

test("validates JSON-RPC responses contain a result", async () => {
  const client = new JsonRpcClient("mock:", 100, 0, async (_url, init) => {
    const request = requestOf(init);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id }));
  });
  await assert.rejects(client.call("eth_chainId"), /RpcMissingResult/);
});

test("HTTP 429 is retried with backoff, including raw sends", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    if (calls < 3) return new Response("busy", { status: 429 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xabc" }), { status: 200 });
  }) as typeof fetch;
  const client = new JsonRpcClient("http://rpc.invalid", 1_000, 0, fakeFetch, 6, 1);
  const result = await client.call<string>("eth_sendRawTransaction", ["0x00"], false);
  assert.equal(result, "0xabc");
  assert.equal(calls, 3);
});

test("HTTP 429 gives up after the retry budget", async () => {
  const fakeFetch = (async () => new Response("busy", { status: 429 })) as typeof fetch;
  const client = new JsonRpcClient("http://rpc.invalid", 1_000, 0, fakeFetch, 2, 1);
  await assert.rejects(client.call("eth_chainId"), /RpcHttp:429/);
});

test("already known after an identical-send retry returns CHECK_BY_HASH", async () => {
  const raw = "0x53c0" as Hex;
  const hash = keccak256(raw);
  let attempts = 0;
  const client = new JsonRpcClient("mock:", 100, 0, async (_url, init) => {
    const request = requestOf(init);
    attempts += 1;
    if (attempts === 1) return new Response("gateway busy", { status: 429 });
    return errorReply(request.id, -32000, "already known");
  }, 1, 1);
  const result = await client.sendRaw(raw, hash, "0x0000000000000000000000000000000000000001", 0n);
  assert.deepEqual(result, { status: "CHECK_BY_HASH", hash });
  assert.equal(attempts, 2);
});

test("nonce too low after retry returns the locally computed hash for lookup", async () => {
  const raw = "0x53c0" as Hex;
  const hash = keccak256(raw);
  const client = new JsonRpcClient("mock:", 100, 0, async (_url, init) => {
    const request = requestOf(init);
    return errorReply(request.id, -32000, "nonce too low");
  });
  assert.deepEqual(await client.sendRaw(raw, hash, "0x0000000000000000000000000000000000000001", 0n), { status: "CHECK_BY_HASH", hash });
});
