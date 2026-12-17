import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Address } from "viem";
import { RelayEngine, RelayPaused, type Challenge } from "./engine.js";
import type { OfferService } from "./offers.js";
import { parseVoucherInput, VoucherFailure, type VoucherService } from "./voucher.js";

export interface RelayHttpOptions {
  allowedHosts: ReadonlySet<string>;
  allowedOrigins: ReadonlySet<string>;
  bodyLimitBytes: number;
  minuteLimit: number;
  hourLimit: number;
  dayLimit: number;
  ipMinuteLimit?: number;
  keyMinuteLimit?: number;
  trustProxy?: boolean;
  disableCleanupTimer?: boolean;
  cleanupIntervalMs?: number;
  retryAfterSeconds?: number;
  offers?: OfferService;
  voucher?: VoucherService;
  voucherIpMinuteLimit?: number;
  voucherKeyMinuteLimit?: number;
  now?: () => number;
}

interface RequestBody {
  [key: string]: unknown;
  k?: unknown;
  challenge?: Omit<Challenge, "expiry"> & { expiry: string | number | bigint };
  sig?: unknown;
}

export class SlidingRateLimiter {
  private readonly requests = new Map<string, number[]>();

  constructor(
    private readonly options: RelayHttpOptions,
    private readonly now: () => number,
  ) {}

  get size(): number { return this.requests.size; }

  prune(): void {
    const cutoff = this.now() - 24 * 60 * 60 * 1000;
    for (const [key, times] of this.requests) {
      const recent = times.filter((time) => time > cutoff);
      if (recent.length) this.requests.set(key, recent);
      else this.requests.delete(key);
    }
    while (this.requests.size > 20_000) this.requests.delete(this.requests.keys().next().value!);
  }

  allow(
    key: string,
    limitsOverride?: { minute: number; hour: number; day: number },
  ): boolean {
    const timestamp = this.now();
    const retained = (this.requests.get(key) ?? []).filter(
      (item) => timestamp - item < 24 * 60 * 60 * 1000,
    );
    const configured = limitsOverride ?? {
      minute: this.options.minuteLimit,
      hour: this.options.hourLimit,
      day: this.options.dayLimit,
    };
    const limits = [
      { windowMs: 60_000, maximum: configured.minute },
      { windowMs: 60 * 60_000, maximum: configured.hour },
      { windowMs: 24 * 60 * 60_000, maximum: configured.day },
    ];

    if (
      limits.some(
        (limit) =>
          retained.filter((item) => timestamp - item < limit.windowMs).length >=
          limit.maximum,
      )
    ) {
      this.requests.set(key, retained);
      return false;
    }

    retained.push(timestamp);
    this.requests.set(key, retained);
    return true;
  }
}

async function readJsonBody(
  request: IncomingMessage,
  maximumBytes: number,
): Promise<RequestBody> {
  const chunks: Buffer[] = [];
  let byteLength = 0;
  let tooLarge = false;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += buffer.byteLength;
    if (byteLength > maximumBytes) {
      tooLarge = true;
      continue;
    }
    chunks.push(buffer);
  }

  if (tooLarge) {
    throw new Error("BodyTooLarge");
  }

  const source = Buffer.concat(chunks).toString("utf8");
  if (!source) {
    return {};
  }
  return JSON.parse(source) as RequestBody;
}

function writeJson(
  response: import("node:http").ServerResponse,
  data: unknown,
): void {
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify(data, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    ),
  );
}

function secureHeaders(response: import("node:http").ServerResponse): void {
  response.setHeader(
    "content-security-policy",
    "default-src 'none'; frame-ancestors 'none'",
  );
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("x-frame-options", "DENY");
  response.setHeader("referrer-policy", "no-referrer");
}

function requestKey(
  request: IncomingMessage,
  body: RequestBody,
): {
  ip: string;
  k: string;
} {
  const challenge = body.challenge;
  return {
    ip: request.socket.remoteAddress ?? "unknown",
    k: String(body.k ?? challenge?.k ?? "").toLowerCase(),
  };
}

export function createRelayHttpServer(
  engine: RelayEngine,
  options: RelayHttpOptions,
): Server {
  const now = options.now ?? Date.now;
  const rateLimiter = new SlidingRateLimiter(options, now);
  const cleanup = options.disableCleanupTimer ? undefined : setInterval(() => rateLimiter.prune(), options.cleanupIntervalMs ?? 60_000);
  cleanup?.unref();

  const server = createServer(async (request, response) => {
    secureHeaders(response);

    // Liveness probe for the hosting platform: answers before the Host allowlist because platform
    // health checks call the instance by an internal address. It returns no data.
    if (request.method === "GET" && request.url === "/healthz") {
      writeJson(response, { status: "ok", voucher: {
        enabled: Boolean(options.voucher), sponsor: options.voucher?.sponsor ?? null,
      } });
      return;
    }

    const host = (request.headers.host ?? "").split(":")[0]!.toLowerCase();
    if (!options.allowedHosts.has(host)) {
      response.writeHead(403).end();
      return;
    }

    const origin = request.headers.origin;
    if (origin && !options.allowedOrigins.has(origin)) {
      response.writeHead(403).end();
      return;
    }
    if (origin) {
      response.setHeader("access-control-allow-origin", origin);
      response.setHeader("vary", "Origin");
    }
    if (request.method === "OPTIONS") {
      response
        .writeHead(204, {
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type",
        })
        .end();
      return;
    }

    const forwarded = options.trustProxy ? request.headers["x-forwarded-for"] : undefined;
    const forwardedIp = typeof forwarded === "string" ? forwarded.split(",").at(-1)?.trim() : undefined;
    const ip = forwardedIp || request.socket.remoteAddress || "unknown";
    if (!rateLimiter.allow(`ip:${ip}`, {
      minute: options.ipMinuteLimit ?? options.minuteLimit,
      hour: options.hourLimit, day: options.dayLimit,
    })) {
      response.setHeader("retry-after", "60");
      response.writeHead(429).end();
      return;
    }

    if (request.method === "GET" && request.url?.startsWith("/activation/")) {
      const k = decodeURIComponent(request.url.slice("/activation/".length)).toLowerCase();
      writeJson(response, { status: await engine.activationStatus(k) });
      return;
    }
    if (request.method === "GET" && request.url === "/offers") {
      if (!options.offers) {
        response.writeHead(503, { "retry-after": "60" }).end();
        return;
      }
      try { writeJson(response, await options.offers.getManifest()); }
      catch {
        response.writeHead(503, { "retry-after": "10" });
        writeJson(response, { error: "OffersTemporarilyUnavailable", retryAfter: 10 });
      }
      return;
    }
    if (request.url === "/offers") {
      response.writeHead(405, { allow: "GET" }).end();
      return;
    }

    try {
      const body = await readJsonBody(request,
        request.url === "/voucher" && options.voucher ? Math.max(options.bodyLimitBytes, 34_000) : options.bodyLimitBytes);
      const keys = requestKey(request, body);
      if (keys.k !== "" &&
          !rateLimiter.allow(`k:${keys.k}`, {
            minute: options.keyMinuteLimit ?? options.minuteLimit,
            hour: options.hourLimit,
            day: options.dayLimit,
          })) {
        response.setHeader("retry-after", "60");
        response.writeHead(429).end();
        return;
      }

      if (request.method === "POST" && request.url === "/challenge") {
        if (typeof body.k !== "string" || !/^0x[\da-f]{40}$/i.test(body.k)) {
          throw new Error("InvalidAddress");
        }
        writeJson(response, engine.challenge(body.k as Address));
        return;
      }

      if (request.method === "POST" && request.url === "/activate") {
        if (!body.challenge || typeof body.sig !== "string") {
          throw new Error("InvalidActivationRequest");
        }
        const challenge: Challenge = {
          ...body.challenge,
          expiry: BigInt(body.challenge.expiry),
        };
        const row = await engine.activate(challenge, body.sig as `0x${string}`);
        writeJson(response, row);
        return;
      }

      if (request.method === "POST" && request.url === "/voucher" && options.voucher) {
        const input = parseVoucherInput(body);
        if (!rateLimiter.allow(`voucher-ip:${ip}`, { minute: options.voucherIpMinuteLimit ?? 5,
          hour: options.hourLimit, day: options.dayLimit }) ||
          !rateLimiter.allow(`voucher-k:${input.k.toLowerCase()}`, { minute: options.voucherKeyMinuteLimit ?? 3,
            hour: options.hourLimit, day: options.dayLimit })) {
          response.setHeader("retry-after", "60");
          response.statusCode = 429;
          writeJson(response, { error: "RATE_LIMIT" });
          return;
        }
        writeJson(response, await options.voucher.issue(input));
        return;
      }

      response.writeHead(404).end();
    } catch (error) {
      if (error instanceof VoucherFailure) {
        response.statusCode = error.status;
        writeJson(response, { error: error.code });
        return;
      }
      if (error instanceof RelayPaused) {
        response.setHeader("retry-after", String(options.retryAfterSeconds ?? 10));
        response.statusCode = 503;
        writeJson(response, { error: error.reason, retryAfter: options.retryAfterSeconds ?? 10 });
        return;
      }
      const status =
        error instanceof Error && error.message === "BodyTooLarge" ? 413 : 400;
      response.statusCode = status;
      writeJson(response, {
        error: error instanceof Error ? error.message : "UnknownError",
      });
    }
  });
  server.on("close", () => { if (cleanup) clearInterval(cleanup); });
  return server;
}
