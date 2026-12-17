import type { Offer } from "@sdk/typed";
import { config } from "../config";
export type RelayOffer = {
  offer: Offer;
  shopSignature: `0x${string}`;
  resourceName: string;
};
export type RelayChallenge = {
  k: `0x${string}`;
  nonce: `0x${string}`;
  expiry: bigint;
  chainId: number;
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export async function relayRequest<T>(
  path: string,
  init?: RequestInit,
  attempts = 3,
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const url = `${config.relayUrl}${path}`;
      const response =
        import.meta.env.DEV && import.meta.env.VITE_MOCK === "1"
          ? await (await import("../mock/fakeRelay")).fakeRelay.fetch(url, init)
          : await fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) });
      if (response.ok) return (await response.json()) as T;
      if (![429, 503].includes(response.status))
        throw new Error(`Relay ${response.status}`);
      const header = Number(response.headers.get("Retry-After"));
      await wait(
        Number.isFinite(header) && header > 0 ? header * 1000 : 500 * 2 ** i,
      );
      last = new Error(`Relay ${response.status}`);
    } catch (error) {
      last = error;
      if (i + 1 === attempts) throw error;
    }
  }
  throw last;
}
export const getOffers = (attempts = 3) =>
  relayRequest<{ offers: RelayOffer[]; generatedAt: number }>("/offers", undefined, attempts);
export async function challenge(k: `0x${string}`): Promise<RelayChallenge> {
  const result = await relayRequest<
    Omit<RelayChallenge, "expiry"> & { expiry: string }
  >("/challenge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ k }),
  });
  return { ...result, expiry: BigInt(result.expiry) };
}

export async function activate(
  challengeValue: RelayChallenge,
  signature: `0x${string}`,
): Promise<{ status: string }> {
  const result = await relayRequest<{
    status?: string;
    state?: string;
  }>("/activate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      challenge: {
        ...challengeValue,
        expiry: challengeValue.expiry.toString(),
      },
      sig: signature,
    }),
  });
  if (result.status === "already_active") return { status: "already_active" };
  if (result.state === "confirmed") return { status: "confirmed" };
  return { status: result.state ?? "pending" };
}

export async function activationStatus(
  k: string,
): Promise<{ status: "none" | "pending" | "confirmed" | "unknown" }> {
  return relayRequest(`/activation/${encodeURIComponent(k)}`);
}
