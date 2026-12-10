import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Address } from "viem";
import { RelayEngine, type Challenge } from "./engine.js";

export interface RelayHttpOptions {
  allowedHosts: ReadonlySet<string>;
  allowedOrigins: ReadonlySet<string>;
  bodyLimitBytes: number;
  minuteLimit: number;
  hourLimit: number;
  dayLimit: number;
  ipMinuteLimit?: number;
  keyMinuteLimit?: number;
  now?: () => number;
}

interface RequestBody {
  k?: unknown;
  challenge?: Omit<Challenge, "expiry"> & { expiry: string | number | bigint };
  sig?: unknown;
}

class SlidingRateLimiter {
  private readonly requests = new Map<string, number[]>();

  constructor(
    private readonly options: RelayHttpOptions,
    private readonly now: () => number,
  ) {}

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

  return createServer(async (request, response) => {
    secureHeaders(response);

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

    try {
      const body = await readJsonBody(request, options.bodyLimitBytes);
      const keys = requestKey(request, body);
      if (
        !rateLimiter.allow(`ip:${keys.ip}`, {
          minute: options.ipMinuteLimit ?? options.minuteLimit,
          hour: options.hourLimit,
          day: options.dayLimit,
        }) ||
        (keys.k !== "" &&
          !rateLimiter.allow(`k:${keys.k}`, {
            minute: options.keyMinuteLimit ?? options.minuteLimit,
            hour: options.hourLimit,
            day: options.dayLimit,
          }))
      ) {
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

      response.writeHead(404).end();
    } catch (error) {
      const status =
        error instanceof Error && error.message === "BodyTooLarge" ? 413 : 400;
      response.statusCode = status;
      writeJson(response, {
        error: error instanceof Error ? error.message : "UnknownError",
      });
    }
  });
}
