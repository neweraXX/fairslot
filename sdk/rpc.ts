import type { Hex } from "viem";
import { keccak256 } from "viem";

export interface RpcError extends Error {
  code?: number;
}

interface JsonRpcResponse<T> {
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransient(error: unknown): boolean {
  if (error instanceof Error && "code" in error) {
    return false;
  }
  return true;
}

export class JsonRpcClient {
  private requestId = 0;

  constructor(
    readonly url: string,
    readonly timeoutMs = 10_000,
    readonly retries = 2,
    private readonly fetchImpl: typeof fetch = fetch,
    readonly rateLimitRetries = 6,
    readonly rateLimitBackoffMs = 1_000,
  ) {}

  async call<T>(
    method: string,
    params: unknown[] = [],
    readOnly = true,
  ): Promise<T> {
    const maxAttempts = readOnly ? this.retries + 1 : 1;
    let lastError: unknown;
    let rateLimitedAttempts = 0;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: ++this.requestId,
            method,
            params,
          }),
          signal: controller.signal,
        });

        if (response.status === 429 && rateLimitedAttempts < this.rateLimitRetries) {
          // Retry the identical raw transaction: its hash and sender nonce stay fixed.
          rateLimitedAttempts += 1;
          attempt -= 1;
          await sleep(this.rateLimitBackoffMs * 2 ** (rateLimitedAttempts - 1));
          continue;
        }
        if (!response.ok) {
          throw new Error(`RpcHttp:${response.status}`);
        }

        const body = (await response.json()) as JsonRpcResponse<T>;
        if (body.error) {
          const rpcError = new Error(body.error.message) as RpcError;
          rpcError.code = body.error.code;
          throw rpcError;
        }
        if (!Object.hasOwn(body, "result")) {
          throw new Error("RpcMissingResult");
        }

        return body.result as T;
      } catch (error) {
        lastError = error;
        if (!readOnly || attempt + 1 === maxAttempts || !isTransient(error)) {
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError;
  }

  async sendRaw(
    raw: Hex,
    expectedHash: Hex,
    sender: string,
    nonce: bigint,
  ): Promise<Hex | { status: "CHECK_BY_HASH"; hash: Hex }> {
    const hash = keccak256(raw);
    if (hash.toLowerCase() !== expectedHash.toLowerCase()) throw new Error("RawTransactionHashMismatch");
    try {
      return await this.call<Hex>("eth_sendRawTransaction", [raw], false);
    } catch (error) {
      if (error instanceof Error && /already known|nonce too low/i.test(error.message)) {
        return { status: "CHECK_BY_HASH", hash };
      }
      if (!(error instanceof DOMException) || error.name !== "AbortError") {
        throw error;
      }

      const transaction = await this.call<unknown | null>(
        "eth_getTransactionByHash",
        [expectedHash],
      );
      if (transaction) {
        return expectedHash;
      }

      const pendingNonce = BigInt(
        await this.call<Hex>("eth_getTransactionCount", [sender, "pending"]),
      );
      if (pendingNonce > nonce) {
        throw new Error("SendOutcomeUnknown: sender nonce advanced");
      }

      throw new Error(
        "SendOutcomeUnknown: inspect before retry; hash and nonce unchanged",
      );
    }
  }
}
