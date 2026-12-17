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
import { createRelayHttpServer, SlidingRateLimiter, type RelayHttpOptions } from "./http.js";
import type { OfferService } from "./offers.js";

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
  let nonces = { latest: 0n, pending: 0n };
  let receiverState = { balance: 0n, nonce: 0n };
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
    async relayNonces() { return nonces; },
    async accountState() { return receiverState; },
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
    setNonces(value: { latest: bigint; pending: bigint }) { nonces = value; },
    setReceiverState(value: { balance: bigint; nonce: bigint }) { receiverState = value; },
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
  offers?: OfferService,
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
  const server = createRelayHttpServer(engine, { ...options(limits), ...(offers ? { offers } : {}) });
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

test("IP limit rejects an oversized request before the body parser and includes Retry-After", async (context) => {
  const { baseUrl } = await startServer(context, { ipMinuteLimit: 1 });
  assert.equal((await requestChallenge(baseUrl)).status, 200);
  const blocked = await fetch(`${baseUrl}/challenge`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ k: customer.address, payload: "x".repeat(10_000) }),
  });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "60");
});

test("GET activation exposes none and pending states by K", async (context) => {
  const { baseUrl } = await startServer(context);
  assert.deepEqual(await (await fetch(`${baseUrl}/activation/${customer.address}`)).json(), { status: "none" });
  const challengeResponse = await requestChallenge(baseUrl);
  const challenge = await challengeResponse.json() as { k: Address; nonce: Hex; expiry: string };
  const signature = await customer.signTypedData({ domain: domainRelay(688689), types: challengeTypes,
    primaryType: "Challenge", message: { k: challenge.k, nonce: challenge.nonce, expiry: BigInt(challenge.expiry) } });
  await fetch(`${baseUrl}/activate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge, sig: signature }) });
  assert.deepEqual(await (await fetch(`${baseUrl}/activation/${customer.address}`)).json(), { status: "pending" });
});

test("relay pause returns 503 and a retry hint while pending nonce exceeds latest", async (context) => {
  const { baseUrl, state } = await startServer(context, { retryAfterSeconds: 17 });
  state.setNonces({ latest: 2n, pending: 3n });
  const challengeResponse = await requestChallenge(baseUrl);
  const challenge = await challengeResponse.json() as { k: Address; nonce: Hex; expiry: string };
  const signature = await customer.signTypedData({ domain: domainRelay(688689), types: challengeTypes,
    primaryType: "Challenge", message: { k: challenge.k, nonce: challenge.nonce, expiry: BigInt(challenge.expiry) } });
  const response = await fetch(`${baseUrl}/activate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge, sig: signature }) });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "17");
});

test("GET offers endpoint is present but unavailable when no offer service is configured", async (context) => {
  const { baseUrl } = await startServer(context);
  const response = await fetch(`${baseUrl}/offers`);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "60");
});

test("GET offers returns the prebuilt manifest and never passes client payload to signer", async (context) => {
  let calls = 0;
  const provider = { async getManifest() { calls += 1; return { generatedAt: 123, offers: [{ offer: { deposit: "5000000" }, shopSignature: "0xabc" }] }; } } as unknown as OfferService;
  const { baseUrl } = await startServer(context, {}, provider);
  const response = await fetch(`${baseUrl}/offers`);
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.deepEqual(await response.json(), { generatedAt: 123, offers: [{ offer: { deposit: "5000000" }, shopSignature: "0xabc" }] });
  const malicious = await fetch(`${baseUrl}/offers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offer: { shop: customer.address } }) });
  assert.equal(malicious.status, 405);
  assert.equal(calls, 1);
});

test("rate limiter forgets an IP after its day-long TTL", async (context) => {
  let clock = 100_000;
  const { baseUrl } = await startServer(context, { ipMinuteLimit: 1, now: () => clock });
  assert.equal((await requestChallenge(baseUrl)).status, 200);
  assert.equal((await requestChallenge(baseUrl)).status, 429);
  clock += 24 * 60 * 60 * 1000 + 1;
  assert.equal((await requestChallenge(baseUrl)).status, 200);
});

test("rate limiter pruning enforces the map size ceiling", () => {
  const limiter = new SlidingRateLimiter(options(), () => 10_000);
  for (let index = 0; index < 20_050; index += 1) {
    assert.equal(limiter.allow(`ip:${index}`, { minute: 100, hour: 100, day: 100 }), true);
  }
  limiter.prune();
  assert.equal(limiter.size, 20_000);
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

test("GET /healthz answers 200 even with an unlisted Host header and reports disabled voucher", async (context) => {
  const { baseUrl } = await startServer(context);
  const { port } = new URL(baseUrl);
  const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = httpRequest(
      { hostname: "127.0.0.1", port: Number(port), path: "/healthz", method: "GET", headers: { host: "10.0.0.7:10000" } },
      (incoming) => {
        let body = "";
        incoming.on("data", (chunk) => { body += String(chunk); });
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, body }));
      },
    );
    request.on("error", reject);
    request.end();
  });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body).voucher, { enabled: false, sponsor: null });
});
