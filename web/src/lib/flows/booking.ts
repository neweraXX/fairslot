import type {
  BookingInput, FlowDependencies, FlowState, PermitBundle, StepListener,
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

function assertCurrentAccount(deps: FlowDependencies, input: BookingInput): void {
  if (deps.accountAddress().toLowerCase() !== input.owner.address.toLowerCase()) {
    throw new Error("AccountChanged");
  }
}

async function verifyAvailable(
  deps: FlowDependencies, input: BookingInput, final = false,
): Promise<boolean> {
  const head = await deps.rpc.latestBlock();
  const errors = await deps.verifyOffer(input, head.timestamp);
  const stale = errors.includes("HEAD_STALE");
  const blocking = errors.filter((error) => error !== "HEAD_STALE");
  if (blocking.includes("OFFER_EXPIRED")) throw new Error("OfferExpired");
  if (blocking.length) {
    throw new Error(`${final ? "OfferChanged" : "InvalidOffer"}:${blocking.join(",")}`);
  }
  if ((await deps.rpc.slotState(input.offer)) !== 0n) throw new Error("SlotTaken");
  return stale;
}

async function confirmBook(
  deps: FlowDependencies, input: BookingInput, hash: `0x${string}`,
): Promise<Pick<FlowState, "bookingId" | "evidence">> {
  const receipt = await deps.rpc.receipt(hash);
  if (!receipt) throw new Error(`TIMEOUT:${hash}`);
  if (receipt.status !== "success") {
    const context = await deps.evidenceContext(input.owner.address, {
      eventName: "Booked", owner: input.owner.address,
    });
    const evidence = await deps.rpc.evidence(hash, context);
    throw new Error(`${evidence.classifier ?? "UNKNOWN"}:${hash}`);
  }
  const booked = receipt.events.find((event) => event.name === "Booked");
  const bookingId = booked?.args.bookingId as `0x${string}` | undefined;
  const owner = booked?.args.owner as string | undefined;
  if (!bookingId || owner?.toLowerCase() !== input.owner.address.toLowerCase()) {
    throw new Error("BookedEventMismatch");
  }
  const context = await deps.evidenceContext(input.owner.address, {
    eventName: "Booked", owner: input.owner.address, bookingId,
  });
  const evidence = await deps.rpc.evidence(hash, context);
  if (evidence.validity !== "VALID" || evidence.status !== 1 ||
      evidence.eventStatus !== "MATCHED") {
    throw new Error(`EvidenceInvalid:${evidence.validity}:${evidence.eventStatus}`);
  }
  return { bookingId, evidence };
}

async function readSigningInputs(deps: FlowDependencies, input: BookingInput) {
  const [balance, allowance, bookNonce, claimNonce] = await Promise.all([
    deps.rpc.tokenBalance(input.owner.address), deps.rpc.allowance(input.owner.address),
    deps.rpc.bookNonce(input.owner.address), deps.rpc.claimNonce(input.owner.address),
  ]);
  assertCurrentAccount(deps, input);
  if (await deps.rpc.usedNonce(input.owner.address, bookNonce)) {
    throw new Error("OwnerNonceAlreadyUsed");
  }
  return { balance, allowance, bookNonce, claimNonce };
}

async function prepareBooking(
  deps: FlowDependencies, input: BookingInput, step: (state: FlowState) => FlowState,
  setSkipped: (value: FlowState["skipped"]) => void,
): Promise<{ payload: PermitBundle; staleHead: boolean }> {
  step({ step: "verifyingOffer" });
  const staleHead = await verifyAvailable(deps, input);
  assertCurrentAccount(deps, input);
  step({ step: "ensuringSessionKey" });
  await ensureSessionKey(deps, input.sessionKey, deps.activationWait);
  assertCurrentAccount(deps, input);
  const { balance, allowance, bookNonce, claimNonce } = await readSigningInputs(deps, input);
  setSkipped([
    ...(balance >= input.offer.deposit ? ["claim" as const] : []),
    ...(allowance >= input.offer.deposit ? ["permit" as const] : []),
  ]);
  step({ step: "ensuringSessionKey" });
  if (balance < input.offer.deposit) {
    assertCurrentAccount(deps, input);
    step({ step: "claim" });
    await deps.rpc.sendClaim(input, claimNonce, deps.clock.nowSeconds() + 300n);
    assertCurrentAccount(deps, input);
  }
  const payload = await deps.rpc.prepareBook(input, allowance < input.offer.deposit, bookNonce, (phase) => {
    assertCurrentAccount(deps, input);
    step({ step: phase });
  });
  assertCurrentAccount(deps, input);
  return { payload, staleHead };
}

export async function runBooking(
  deps: FlowDependencies, input: BookingInput, onStep: StepListener,
): Promise<FlowState> {
  const key = pendingBookingKey(input.owner.address, input.offer.offerId);
  let skipped: FlowState["skipped"];
  let payload: PermitBundle | undefined;
  let broadcast = false;
  const step = (state: FlowState) => emit(onStep, { ...state, skipped });
  try {
    const prepared = await prepareBooking(deps, input, step, (value) => { skipped = value; });
    payload = prepared.payload;
    step({ step: "preflight" });
    await deps.rpc.preflight({ input, permit: payload });
    assertCurrentAccount(deps, input);
    const finalStale = await verifyAvailable(deps, input, true);
    assertCurrentAccount(deps, input);
    step({ step: "sending", message: prepared.staleHead || finalStale
      ? "The latest block timestamp may be stale." : undefined });
    assertCurrentAccount(deps, input);
    const hash = await deps.rpc.sendBook(input, payload);
    broadcast = true;
    const pending: StoredPendingBooking = {
      hash, owner: input.owner.address, offer: input.offer,
      shopSignature: input.shopSignature, sessionAddress: input.sessionKey.address,
      broadcastAt: deps.clock.nowMilliseconds(),
    };
    deps.storage.set(key, encodePendingBooking(pending));
    step({ step: "confirming", hash });
    const result = await confirmBook(deps, input, hash);
    deps.storage.remove(key);
    return step({ step: "confirmed", hash, ...result });
  } catch (error) {
    if (!broadcast && classifyFlowError(error).reason === "AccountChanged") {
      if (payload) payload.callData = undefined;
      payload = undefined;
    }
    return step(classifyFlowError(error));
  }
}
