import type { Offer } from "@sdk/typed";
import { isAddress, type Address, type Hex } from "viem";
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
export type VoucherReply = {
  sig: Hex;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  epoch: bigint;
  sponsor: Address;
} | { denied: string };

export async function requestVoucher(input: {
  k: Address; txNonce: bigint; to: Address; data: Hex;
  gasLimit?: bigint; maxFeePerGas?: bigint;
}): Promise<VoucherReply> {
  // The mock path is only included in development builds.
  if (import.meta.env.DEV && import.meta.env.VITE_MOCK === "1") {
    const { fakeChain } = await import("../mock/fakeChain");
    if (fakeChain.faults.voucherRelayError) throw new Error("Relay 503");
    if (fakeChain.faults.voucherDenied) return { denied: fakeChain.faults.voucherDenied };
    return { sig: `0x${"11".repeat(65)}` as Hex, gasLimit: input.gasLimit ?? 500_000n,
      maxFeePerGas: input.maxFeePerGas ?? 1_000_000_000n,
      epoch: 0n, sponsor: config.voucherSponsor! };
  }
  const reply = await relayRequest<Record<string, unknown>>("/voucher", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ k: input.k, txNonce: input.txNonce.toString(),
      // relay accepts exactly k, txNonce, to, data (parseVoucherInput); gas and fee are chosen by the relay
      to: input.to, data: input.data }),
  });
  if (typeof reply.denied === "string") return { denied: reply.denied };
  if (typeof reply.sig !== "string" || typeof reply.sponsor !== "string" ||
    !isAddress(reply.sponsor) || !/^0x[0-9a-fA-F]{130}$/.test(reply.sig)) {
    throw new Error("InvalidVoucherRelayResponse");
  }
  try {
    const gasLimit = BigInt(reply.gasLimit as string);
    const maxFeePerGas = BigInt(reply.maxFeePerGas as string);
    const epoch = BigInt(reply.epoch as string);
    if (gasLimit <= 0n || maxFeePerGas <= 0n || epoch < 0n) throw new Error();
    return { sig: reply.sig as Hex, sponsor: reply.sponsor,
      gasLimit, maxFeePerGas, epoch };
  } catch { throw new Error("InvalidVoucherRelayResponse"); }
}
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
