// On-chain reads used by the booking and cancel flows (viem public client).
import { encodeAbiParameters, keccak256, parseAbiItem, type AbiEvent, type Address, type Hex } from "viem";
import bookAbi from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import tokenAbi from "@sdk/abi/FairSlotToken.json" with { type: "json" };
import { publicClient } from "../../chain";
import { config } from "../../../config";
import type { BookingInput } from "../types";
import { randomNonce } from "./shared";

const ratedEvent = parseAbiItem(
  "event Rated(bytes32 indexed bookingId, address indexed shop, address indexed owner, " +
  "uint8 stars, bytes32 commentHash, bool shopCancelled)",
) as AbiEvent;

/** Read the matching on-chain event. An unavailable log leaves the rating unknown. */
export async function readRatedStars(id: Hex, latest: bigint): Promise<number | null> {
  const minimum = config.deployBlock ?? 0n;
  let high = latest;
  while (high >= minimum) {
    const low = high > 9_999n ? high - 9_999n : 0n;
    const fromBlock = low > minimum ? low : minimum;
    const logs = await publicClient.getLogs({
      address: config.book, event: ratedEvent, args: { bookingId: id }, fromBlock, toBlock: high,
    });
    const stars = (logs.at(-1)?.args as { stars?: number } | undefined)?.stars;
    if (stars !== undefined && Number(stars) >= 1 && Number(stars) <= 5) return Number(stars);
    if (fromBlock === 0n || fromBlock === minimum) return null;
    high = fromBlock - 1n;
  }
  return null;
}

async function readBook<T>(functionName: string, args: readonly unknown[]) {
  return (await publicClient.readContract({
    address: config.book,
    abi: bookAbi,
    functionName,
    args,
  })) as T;
}

async function readToken<T>(
  functionName: string,
  args: readonly unknown[],
  blockNumber?: bigint,
) {
  return (await publicClient.readContract({
    address: config.token,
    abi: tokenAbi,
    functionName,
    args,
    ...(blockNumber === undefined ? {} : { blockNumber }),
  })) as T;
}

function slotKey(offer: BookingInput["offer"]): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }, { type: "uint64" }],
      [offer.shop, offer.resourceId, offer.start],
    ),
  );
}

// Pick a random 256-bit nonce that the contract has not seen yet for this owner.
async function freshNonce(isUsed: (nonce: bigint) => Promise<boolean>) {
  let nonce = randomNonce();
  while (await isUsed(nonce)) nonce = randomNonce();
  return nonce;
}

function normalizeBooking(result: unknown) {
  const row = Array.isArray(result)
    ? {
        state: result[0] as number,
        owner: result[1] as Address,
        cancelBy: result[6] as bigint,
        deposit: result[7] as bigint,
        end: result[5] as bigint,
        rated: result[9] as boolean,
        shop: result[2] as Address,
      }
    : (result as Record<string, bigint | Address | boolean>);
  return {
    state: Number(row.state),
    owner: row.owner as Address,
    cancelBy: BigInt(row.cancelBy),
    amount: BigInt(row.deposit),
    end: BigInt(row.end),
    rated: Boolean(row.rated),
    shop: row.shop as Address,
  };
}

export function createReads() {
  return {
    async latestBlock() {
      const block = await publicClient.getBlock({ blockTag: "latest" });
      return { number: block.number, timestamp: block.timestamp };
    },
    async slotState(offer: BookingInput["offer"]) {
      return BigInt(await readBook<number>("slotState", [slotKey(offer)]));
    },
    tokenBalance: (owner: Address) => readToken<bigint>("balanceOf", [owner]),
    tokenBalanceAt: (owner: Address, block: bigint) =>
      readToken<bigint>("balanceOf", [owner], block),
    allowance: (owner: Address) =>
      readToken<bigint>("allowance", [owner, config.book]),
    tokenNonce: (owner: Address) => readToken<bigint>("nonces", [owner]),
    async usedNonce(owner: Address, nonce: bigint) {
      return Boolean(await readBook("usedNonce", [owner, nonce]));
    },
    claimNonce: (owner: Address) =>
      freshNonce((nonce) => readToken<boolean>("usedNonce", [owner, nonce])),
    bookNonce: (owner: Address) =>
      freshNonce((nonce) => readBook<boolean>("usedNonce", [owner, nonce])),
    async readBooking(id: Hex) {
      return normalizeBooking(await readBook("bookings", [id]));
    },
  };
}

export type Reads = ReturnType<typeof createReads>;
