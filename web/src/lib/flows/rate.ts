import { keccak256, stringToBytes, type Address, type Hex } from "viem";
import { config } from "../../config";
import { classifyFlowError } from "./errors";
import { ensureSessionKey } from "./session";
import type { BookingRecord, FlowDependencies, FlowState, RateInput, StepListener } from "./types";

const zeroHash = `0x${"00".repeat(32)}` as Hex;
interface PendingRate {
  hash: Hex;
  owner: Address;
  bookingId: Hex;
  stars: number;
  commentHash: Hex;
  shop: Address;
  shopCancelled: boolean;
  broadcastAt: number;
}

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}

export function pendingRateKey(owner: Address, bookingId: Hex): string {
  return `fairslot.pending-rate:${owner.toLowerCase()}:${bookingId.toLowerCase()}`;
}

function commentHash(comment?: string): Hex {
  const trimmed = comment?.trim() ?? "";
  if (Array.from(trimmed).length > 280) throw new Error("CommentTooLong");
  return trimmed ? keccak256(stringToBytes(trimmed)) : zeroHash;
}

function validateRating(record: BookingRecord, input: RateInput, timestamp: bigint): void {
  if (record.owner.toLowerCase() !== input.owner.address.toLowerCase())
    throw new Error("RatingNotAllowed:WrongBookingOwner");
  if (record.rated === true) throw new Error("AlreadyRated");
  if (record.rated === undefined || record.end === undefined || !record.shop)
    throw new Error("RatingNotAllowed:BookingDataUnavailable");
  if (record.state !== 1 && record.state !== 3 && record.state !== 4)
    throw new Error("RatingNotAllowed:WrongState");
  if (record.state !== 3 && timestamp < record.end)
    throw new Error("RatingNotAllowed:TooEarly");
}

function matchingRatedEvent(receipt: Awaited<ReturnType<FlowDependencies["rpc"]["receipt"]>>,
  pending: PendingRate): boolean {
  const event = receipt?.events.find((entry) => entry.name === "Rated" &&
    entry.address.toLowerCase() === config.book.toLowerCase());
  if (!event) return false;
  const args = event.args;
  return String(args.bookingId).toLowerCase() === pending.bookingId.toLowerCase() &&
    String(args.owner).toLowerCase() === pending.owner.toLowerCase() &&
    String(args.shop).toLowerCase() === pending.shop.toLowerCase() &&
    Number(args.stars) === pending.stars &&
    String(args.commentHash).toLowerCase() === pending.commentHash.toLowerCase() &&
    args.shopCancelled === pending.shopCancelled;
}

async function confirmRate(deps: FlowDependencies, pending: PendingRate,
  onStep: StepListener): Promise<FlowState> {
  const key = pendingRateKey(pending.owner, pending.bookingId);
  emit(onStep, { step: "confirming", hash: pending.hash });
  const receipt = await deps.rpc.receipt(pending.hash);
  if (!receipt) return emit(onStep, { step: "failed", reason: "UNKNOWN",
    message: `Confirmation unknown: ${pending.hash}`, hash: pending.hash });
  if (receipt.status !== "success") throw new Error(`APPROVED_APP_REVERT:${pending.hash}`);
  if (!matchingRatedEvent(receipt, pending)) throw new Error("RatedEventMismatch");
  const context = await deps.evidenceContext(pending.owner, {
    eventName: "Rated", owner: pending.owner, bookingId: pending.bookingId,
    shop: pending.shop, stars: pending.stars, commentHash: pending.commentHash,
    shopCancelled: pending.shopCancelled,
  });
  const evidence = await deps.rpc.evidence(pending.hash, context);
  if (evidence.validity !== "VALID" || evidence.status !== 1 ||
    evidence.eventStatus !== "MATCHED") throw new Error("RatingEvidenceMismatch");
  deps.storage.remove(key);
  return emit(onStep, { step: "confirmed", hash: pending.hash,
    bookingId: pending.bookingId, evidence });
}

export async function runRate(deps: FlowDependencies, input: RateInput,
  onStep: StepListener): Promise<FlowState> {
  try {
    const key = pendingRateKey(input.owner.address, input.bookingId);
    const saved = deps.storage.get(key);
    if (saved) {
      const pending = JSON.parse(saved) as PendingRate;
      if (pending.owner?.toLowerCase() !== input.owner.address.toLowerCase() ||
        pending.bookingId?.toLowerCase() !== input.bookingId.toLowerCase())
        throw new Error("PendingRateMismatch");
      return await confirmRate(deps, pending, onStep);
    }
    emit(onStep, { step: "verifyingOffer" });
    if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5)
      throw new Error("RatingNotAllowed:BadStars");
    const hash = commentHash(input.comment);
    const head = await deps.rpc.latestBlock();
    const record = await deps.rpc.readBooking(input.bookingId);
    validateRating(record, input, head.timestamp);
    if (deps.accountAddress().toLowerCase() !== input.owner.address.toLowerCase())
      throw new Error("AccountChanged");
    await ensureSessionKey(deps, input.sessionKey, deps.activationWait);
    const nonce = await deps.rpc.bookNonce(input.owner.address);
    const signature = await deps.rpc.prepareRate(input, nonce, hash);
    emit(onStep, { step: "preflight" });
    await deps.rpc.preflightRate(input, signature);
    emit(onStep, { step: "sending" });
    const txHash = await deps.rpc.sendRate(input, signature);
    const pending: PendingRate = { hash: txHash, owner: input.owner.address,
      bookingId: input.bookingId, stars: input.stars, commentHash: hash,
      shop: record.shop!, shopCancelled: record.state === 3,
      broadcastAt: deps.clock.nowMilliseconds() };
    deps.storage.set(key, JSON.stringify(pending));
    return await confirmRate(deps, pending, onStep);
  } catch (error) {
    return emit(onStep, classifyFlowError(error));
  }
}
