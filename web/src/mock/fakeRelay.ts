import {
  encodeAbiParameters,
  keccak256,
  recoverTypedDataAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { signatures } from "@sdk/fairslot";
import { domainRelay, type Offer } from "@sdk/typed";
import { fakeChain } from "./fakeChain";
import { config } from "../config";

const relayAccount = privateKeyToAccount(`0x${"00".repeat(31)}01`);
const relayChallengeTypes = {
  Challenge: [
    { name: "k", type: "address" },
    { name: "nonce", type: "bytes32" },
    { name: "expiry", type: "uint64" },
  ],
} as const;

function response(
  status: number,
  data: unknown,
  retryAfter?: number,
): Response {
  const headers = new Headers({ "content-type": "application/json" });
  if (retryAfter !== undefined) headers.set("retry-after", String(retryAfter));
  const json = JSON.stringify(data, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
  return new Response(status === 200 ? json : "", { status, headers });
}

export class FakeRelay {
  counter = 0;
  readonly active = new Set<string>();
  readonly challenges = new Map<
    string,
    { k: Address; nonce: Hex; expiry: bigint; chainId: number }
  >();
  readonly faultResponses: Array<429 | 503> = [];

  reset(): void {
    this.counter = 0;
    this.active.clear();
    this.challenges.clear();
    this.faultResponses.length = 0;
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const fault = this.faultResponses.shift();
    if (fault) return response(fault, { error: "MockRelayBusy" }, 1);
    const url = new URL(String(input));
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : {};
    if (url.pathname === "/offers" && init?.method !== "POST") {
      return response(200, await this.offerManifest());
    }
    if (url.pathname === "/challenge" && init?.method === "POST") {
      return response(200, this.createChallenge(String(body.k) as Address));
    }
    if (url.pathname === "/activate" && init?.method === "POST") {
      return response(200, await this.activate(body));
    }
    if (url.pathname.startsWith("/activation/")) {
      const key = decodeURIComponent(
        url.pathname.slice("/activation/".length),
      ).toLowerCase();
      return response(200, {
        status: this.active.has(key) ? "confirmed" : "none",
      });
    }
    return response(404, { error: "NotFound" });
  }

  private createChallenge(key: Address) {
    this.counter += 1;
    const nonce = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "uint256" }],
        [key, BigInt(this.counter)],
      ),
    );
    const challenge = {
      k: key,
      nonce,
      expiry: this.now() + 300n,
      chainId: config.chainId,
    };
    this.challenges.set(nonce, challenge);
    return { ...challenge, expiry: challenge.expiry.toString() };
  }

  private async activate(body: Record<string, unknown>) {
    const challenge = body.challenge as {
      k: Address;
      nonce: Hex;
      expiry: string;
      chainId: number;
    };
    const signature = body.sig as Hex;
    const saved = this.challenges.get(challenge.nonce);
    if (!saved || BigInt(challenge.expiry) <= this.now()) {
      return { error: "InvalidChallenge" };
    }
    const signer = await recoverTypedDataAddress({
      domain: domainRelay(config.chainId),
      types: relayChallengeTypes,
      primaryType: "Challenge",
      message: { ...challenge, expiry: BigInt(challenge.expiry) },
      signature,
    } as never);
    if (signer.toLowerCase() !== challenge.k.toLowerCase()) {
      return { error: "InvalidSignature" };
    }
    if (this.active.has(challenge.k.toLowerCase())) {
      return { status: "already_active", balanceWei: "1", nonce: "0" };
    }
    this.active.add(challenge.k.toLowerCase());
    fakeChain.fundSession(challenge.k);
    this.challenges.delete(challenge.nonce);
    return { status: "confirmed" };
  }

  private async offerManifest() {
    const now = this.now();
    const start = (now / 1800n + 3n) * 1800n;
    const offers = await Promise.all(
      config.resources.slice(0, 3).map(async (resource, index) => {
        const resourceId = keccak256(new TextEncoder().encode(resource));
        const offer: Offer = {
          shop: config.shopAddress,
          resourceId,
          start: start + BigInt(index * 1800),
          end: start + BigInt(index * 1800) + 1800n,
          deposit: config.deposit,
          cancelBy: start + BigInt(index * 1800) - 1200n,
          feeBps: config.feeBps,
          offerId: BigInt(index + 1),
          expiry: this.faultExpired(start, index),
        };
        const shopSignature = await signatures.offer(
          relayAccount,
          config.chainId,
          offer,
        );
        const slotKey = keccak256(
          encodeAbiParameters(
            [{ type: "address" }, { type: "bytes32" }, { type: "uint64" }],
            [offer.shop, offer.resourceId, offer.start],
          ),
        );
        if (fakeChain.faults.bookedBeforeStart && index === 0) {
          fakeChain.slots.set(slotKey.toLowerCase(), 1);
        }
        return { offer, shopSignature, resourceName: resource };
      }),
    );
    return { offers, generatedAt: Number(now) };
  }

  private now(): bigint {
    return fakeChain.timestamp;
  }

  private faultExpired(start: bigint, index: number): bigint {
    if (fakeChain.faults.offerExpired && index === 0) return this.now() - 1n;
    return start + BigInt(index * 1800) - 600n;
  }
}

export const fakeRelay = new FakeRelay();
