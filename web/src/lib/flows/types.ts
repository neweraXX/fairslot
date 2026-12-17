import type { Address, Hex, LocalAccount } from "viem";
import type { EvidenceContext, TxEvidence } from "@sdk/evidence";
import type { Offer } from "@sdk/typed";
import type { TypedSigner } from "@sdk/signer";
import type { RelayChallenge } from "../relay";

export type BookingStage =
  | "idle"
  | "verifyingOffer"
  | "ensuringSessionKey"
  | "claim"
  | "permit"
  | "bookIntent"
  | "preflight"
  | "sending"
  | "confirming"
  | "confirmed"
  | "failed";

export type FlowFailure =
  | "UserRejected"
  | "Unauthorized"
  | "ChainNotAdded"
  | "RelayBusy"
  | "PreflightBlocked"
  | "SPONSOR_DECLINED"
  | "APPROVED_APP_REVERT"
  | "TIMEOUT"
  | "UNKNOWN"
  | "OfferExpired"
  | "SlotTaken"
  | "AccountChanged"
  | "RatingNotAllowed"
  | "AlreadyRated"
  | "CommentTooLong";

export interface FlowState {
  step: BookingStage;
  skipped?: ("claim" | "permit")[];
  hash?: Hex;
  owner?: Address;
  /** Receipt knowledge for a booking hash; undefined for other flows. */
  receiptStatus?: "pending" | "success" | "reverted";
  bookingId?: Hex;
  reason?: FlowFailure;
  message?: string;
  evidence?: TxEvidence;
}

export interface BookingInput {
  offer: Offer;
  shopSignature: Hex;
  owner: TypedSigner;
  sessionKey: LocalAccount;
  sponsor: Address;
}

export interface StoredPendingBooking {
  hash: Hex;
  owner: Address;
  offer: Offer;
  shopSignature: Hex;
  sessionAddress: Address;
  broadcastAt: number;
  skipped?: FlowState["skipped"];
}

export interface BookingStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface BookingRelay {
  challenge(key: Address): Promise<RelayChallenge>;
  activate(
    challenge: RelayChallenge,
    signature: Hex,
  ): Promise<{ status: string }>;
  activation(key: Address): Promise<{ status: string }>;
}

export interface BookingRpc {
  latestBlock(): Promise<{ number: bigint; timestamp: bigint }>;
  slotState(offer: Offer): Promise<bigint>;
  tokenBalance(owner: Address): Promise<bigint>;
  allowance(owner: Address): Promise<bigint>;
  usedNonce(owner: Address, nonce: bigint): Promise<boolean>;
  tokenNonce(owner: Address): Promise<bigint>;
  claimNonce(owner: Address): Promise<bigint>;
  bookNonce(owner: Address): Promise<bigint>;
  sendClaim(input: BookingInput, nonce: bigint, deadline: bigint): Promise<Hex>;
  prepareBook(
    input: BookingInput,
    needsPermit: boolean,
    nonce: bigint,
    onSignature: (step: "permit" | "bookIntent") => void,
  ): Promise<PermitBundle>;
  sendBook(input: BookingInput, permit: PermitBundle): Promise<Hex>;
  preflight(hashless: {
    input: BookingInput;
    permit: PermitBundle;
  }): Promise<void>;
  receipt(hash: Hex): Promise<FlowReceipt | null>;
  evidence(hash: Hex, context: EvidenceContext): Promise<TxEvidence>;
  readBooking(id: Hex): Promise<BookingRecord>;
  prepareCancel(input: CancelInput, nonce: bigint): Promise<Hex>;
  preflightCancel(input: CancelInput, signature: Hex): Promise<void>;
  sendCancel(input: CancelInput, signature: Hex): Promise<Hex>;
  prepareRate(input: RateInput, nonce: bigint, commentHash: Hex): Promise<Hex>;
  preflightRate(input: RateInput, signature: Hex): Promise<void>;
  sendRate(input: RateInput, signature: Hex): Promise<Hex>;
  tokenBalanceAt(owner: Address, block: bigint): Promise<bigint>;
}

export interface PermitBundle {
  use: boolean;
  value: bigint;
  deadline: bigint;
  v: number;
  r: Hex;
  s: Hex;
  callData?: Hex;
}

export interface FlowReceipt {
  status: "success" | "reverted";
  blockNumber: bigint;
  events: Array<{
    name: string;
    address: Address;
    args: Record<string, unknown>;
  }>;
}

export interface BookingRecord {
  owner: Address;
  state: number;
  cancelBy: bigint;
  amount: bigint;
  end?: bigint;
  rated?: boolean;
  shop?: Address;
}

export interface RateInput {
  bookingId: Hex;
  owner: TypedSigner;
  sessionKey: LocalAccount;
  stars: number;
  comment?: string;
}

export interface CancelInput {
  bookingId: Hex;
  owner: TypedSigner;
  sessionKey: LocalAccount;
  sponsor: Address;
  record: BookingRecord;
}

export interface FlowDependencies {
  rpc: BookingRpc;
  relay: BookingRelay;
  clock: { nowSeconds(): bigint; nowMilliseconds(): number };
  storage: BookingStorage;
  verifyOffer(input: BookingInput, timestamp: bigint): Promise<string[]>;
  evidenceContext(
    owner: Address,
    expectedAction: EvidenceContext["expectedAction"],
  ): Promise<EvidenceContext>;
  accountAddress(): Address;
  /** Optional override of how long to wait for the session-key activation (tests use a fast one). */
  activationWait?: { intervalMs: number; timeoutMs: number; sleep: (ms: number) => Promise<void> };
}

export type StepListener = (state: FlowState) => void;
