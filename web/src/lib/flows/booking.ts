import type {
  BookingInput,
  FlowDependencies,
  FlowState,
  StepListener,
  StoredPendingBooking,
} from "./types";
import { classifyFlowError } from "./errors";
import { encodePendingBooking, pendingBookingKey } from "./pending";
import { ensureSessionKey } from "./session";

export { readPendingBooking, resumeBooking } from "./pending";

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}

export async function runBooking(
  deps: FlowDependencies,
  input: BookingInput,
  onStep: StepListener,
): Promise<FlowState> {
  const key = pendingBookingKey(input.owner.address, input.offer.offerId);
  try {
    emit(onStep, { step: "verifyingOffer" });
    const head = await deps.rpc.latestBlock();
    const offerErrors = await deps.verifyOffer(input, head.timestamp);
    const staleHead = offerErrors.includes("HEAD_STALE");
    const blockingErrors = offerErrors.filter((error) => error !== "HEAD_STALE");
    if (blockingErrors.includes("OFFER_EXPIRED")) throw new Error("OfferExpired");
    if (blockingErrors.length > 0) {
      throw new Error(`InvalidOffer:${blockingErrors.join(",")}`);
    }
    if ((await deps.rpc.slotState(input.offer)) !== 0n) throw new Error("SlotTaken");

    emit(onStep, { step: "ensuringSessionKey" });
    await ensureSessionKey(deps, input.sessionKey, deps.activationWait);
    assertCurrentAccount(deps, input);

    const [balance, allowance, bookNonce, claimNonce] = await Promise.all([
      deps.rpc.tokenBalance(input.owner.address),
      deps.rpc.allowance(input.owner.address),
      deps.rpc.bookNonce(input.owner.address),
      deps.rpc.claimNonce(input.owner.address),
    ]);
    if (await deps.rpc.usedNonce(input.owner.address, bookNonce)) {
      throw new Error("OwnerNonceAlreadyUsed");
    }
    if (balance < input.offer.deposit) {
      emit(onStep, { step: "claim" });
      await deps.rpc.sendClaim(input, claimNonce, deps.clock.nowSeconds() + 300n);
    }

    emit(onStep, { step: "permit" });
    const permit = await deps.rpc.prepareBook(
      input,
      allowance < input.offer.deposit,
      bookNonce,
    );
    emit(onStep, { step: "bookIntent" });
    emit(onStep, { step: "preflight" });
    await deps.rpc.preflight({ input, permit });
    const latest = await deps.rpc.latestBlock();
    const finalOfferErrors = await deps.verifyOffer(input, latest.timestamp);
    const finalStale = finalOfferErrors.includes("HEAD_STALE");
    const finalErrors = finalOfferErrors.filter((error) => error !== "HEAD_STALE");
    if (finalErrors.includes("OFFER_EXPIRED")) throw new Error("OfferExpired");
    if (finalErrors.length > 0) {
      throw new Error(`OfferChanged:${finalErrors.join(",")}`);
    }
    if ((await deps.rpc.slotState(input.offer)) !== 0n) throw new Error("SlotTaken");
    assertCurrentAccount(deps, input);

    emit(onStep, {
      step: "sending",
      message:
        staleHead || finalStale
          ? "The latest block timestamp may be stale."
          : undefined,
    });
    const hash = await deps.rpc.sendBook(input, permit);
    const pending: StoredPendingBooking = {
      hash,
      owner: input.owner.address,
      offer: input.offer,
      shopSignature: input.shopSignature,
      sessionAddress: input.sessionKey.address,
      broadcastAt: deps.clock.nowMilliseconds(),
    };
    deps.storage.set(key, encodePendingBooking(pending));
    emit(onStep, { step: "confirming", hash });
    const receipt = await deps.rpc.receipt(hash);
    if (!receipt) throw new Error(`TIMEOUT:${hash}`);
    if (receipt.status !== "success") {
      const context = await deps.evidenceContext(input.owner.address, {
        eventName: "Booked",
        owner: input.owner.address,
      });
      const evidence = await deps.rpc.evidence(hash, context);
      throw new Error(`${evidence.classifier ?? "UNKNOWN"}:${hash}`);
    }
    const booked = receipt.events.find((event) => event.name === "Booked");
    const bookingId = booked?.args.bookingId as `0x${string}` | undefined;
    const eventOwner = booked?.args.owner as string | undefined;
    if (!bookingId || eventOwner?.toLowerCase() !== input.owner.address.toLowerCase()) {
      throw new Error("BookedEventMismatch");
    }
    const context = await deps.evidenceContext(input.owner.address, {
      eventName: "Booked",
      owner: input.owner.address,
      bookingId,
    });
    const evidence = await deps.rpc.evidence(hash, context);
    if (
      evidence.validity !== "VALID" ||
      evidence.status !== 1 ||
      evidence.eventStatus !== "MATCHED"
    ) {
      throw new Error(`EvidenceInvalid:${evidence.validity}:${evidence.eventStatus}`);
    }
    deps.storage.remove(key);
    return emit(onStep, { step: "confirmed", hash, bookingId, evidence });
  } catch (error) {
    return emit(onStep, classifyFlowError(error));
  }
}

function assertCurrentAccount(
  deps: FlowDependencies,
  input: BookingInput,
): void {
  if (deps.accountAddress().toLowerCase() !== input.owner.address.toLowerCase()) {
    throw new Error("AccountChanged");
  }
}
