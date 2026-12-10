import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { domainRelay } from "../sdk/typed.js";
import { RelayEngine, type LedgerRow, type RelayAdapter } from "./engine.js";
import { createRelayHttpServer, type RelayHttpOptions } from "./http.js";

const customer = privateKeyToAccount(`0x${"00".repeat(31)}01` as Hex);
const challengeTypes = {
  Challenge: [
    { name: "k", type: "address" },
    { name: "nonce", type: "bytes32" },
    { name: "expiry", type: "uint64" },
  ],
} as const;

function makeAdapter() {
  let sends = 0;
  let broadcasts = 0;
  let balance = 10n ** 18n;
  const adapter: RelayAdapter = {
    async prepareOneWei(_k: Address) {
      sends += 1;
      return {
        rawTx: "0x53c0" as Hex,
        hash: `0x${"11".repeat(32)}` as Hex,
        nonce: BigInt(sends - 1),
        maxFeeWei: 20_000n,
      };
    },
    async broadcast(_row: LedgerRow) {
      broadcasts += 1;
    },
    async reconcile() {
      return "pending";
    },
    async balance() {
      return balance;
    },
  };
  return {
    adapter,
    get sends() {
      return sends;
    },
    get broadcasts() {
      return broadcasts;
    },
    setBalance(value: bigint) {
      balance = value;
    },
  };
}

function options(overrides: Partial<RelayHttpOptions> = {}): RelayHttpOptions {
  return {
    allowedHosts: new Set(["127.0.0.1"]),
    allowedOrigins: new Set(["https://app.example"]),
    bodyLimitBytes: 1024,
    minuteLimit: 100,
    hourLimit: 100,
    dayLimit: 100,
    ...overrides,
  };
}

async function startServer(
  context: TestContext,
  limits: Partial<RelayHttpOptions> = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "fairslot-relay-http-"));
  const state = makeAdapter();
  const engine = new RelayEngine(
    join(directory, "ledger.jsonl"),
    688689,
    state.adapter,
    1n,
    10n ** 18n,
  );
  await engine.load();
  const server = createRelayHttpServer(engine, options(limits));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  context.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  return { baseUrl, state };
}

async function requestChallenge(baseUrl: string, k = customer.address) {
  return fetch(`${baseUrl}/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ k }),
  });
}

test("rejects a request with an unlisted Host header", async (context) => {
  const { baseUrl } = await startServer(context);
  const { port } = new URL(baseUrl);
  const response = await new Promise<number>((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: "127.0.0.1",
        port: Number(port),
        path: "/challenge",
        method: "POST",
        headers: {
          host: "attacker.invalid",
          "content-type": "application/json",
        },
      },
      (incoming) => {
        incoming.resume();
        incoming.on("end", () => resolve(incoming.statusCode ?? 0));
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify({ k: customer.address }));
  });
  assert.equal(response, 403);
});

test("rejects bodies above the configured byte limit", async (context) => {
  const { baseUrl } = await startServer(context, { bodyLimitBytes: 24 });
  const response = await fetch(`${baseUrl}/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ k: customer.address, extra: "x".repeat(100) }),
  });
  assert.equal(response.status, 413);
});

test("allows configured CORS origins and rejects unconfigured origins", async (context) => {
  const { baseUrl } = await startServer(context);
  const allowed = await fetch(`${baseUrl}/challenge`, {
    method: "POST",
    headers: {
      origin: "https://app.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ k: customer.address }),
  });
  assert.equal(allowed.status, 200);
  assert.equal(
    allowed.headers.get("access-control-allow-origin"),
    "https://app.example",
  );

  const denied = await fetch(`${baseUrl}/challenge`, {
    method: "POST",
    headers: {
      origin: "https://evil.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ k: customer.address }),
  });
  assert.equal(denied.status, 403);
});

test("enforces separate per-IP and per-K minute limits", async (context) => {
  const byIp = await startServer(context, { minuteLimit: 1 });
  assert.equal((await requestChallenge(byIp.baseUrl)).status, 200);
  assert.equal(
    (
      await requestChallenge(
        byIp.baseUrl,
        "0x0000000000000000000000000000000000000002",
      )
    ).status,
    429,
  );

  const byKey = await startServer(context, {
    minuteLimit: 100,
    ipMinuteLimit: 100,
    keyMinuteLimit: 1,
  });
  assert.equal((await requestChallenge(byKey.baseUrl)).status, 200);
  assert.equal((await requestChallenge(byKey.baseUrl)).status, 429);
});

test("ten concurrent activation requests for one K broadcast only once", async (context) => {
  const { baseUrl, state } = await startServer(context, {
    minuteLimit: 100,
    hourLimit: 100,
    dayLimit: 100,
  });
  const challengeResponse = await requestChallenge(baseUrl);
  const challenge = (await challengeResponse.json()) as {
    k: Address;
    nonce: Hex;
    expiry: string;
    chainId: number;
  };
  const signature = await customer.signTypedData({
    domain: domainRelay(688689),
    types: challengeTypes,
    primaryType: "Challenge",
    message: {
      k: challenge.k,
      nonce: challenge.nonce,
      expiry: BigInt(challenge.expiry),
    },
  });
  const body = JSON.stringify({ challenge, sig: signature });
  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    ),
  );

  const results = await Promise.all(
    responses.map(async (response) => ({
      status: response.status,
      body: await response.text(),
    })),
  );
  assert.ok(
    results.every((result) => result.status === 200),
    JSON.stringify(results),
  );
  assert.equal(state.sends, 1);
  assert.equal(state.broadcasts, 1);
});
