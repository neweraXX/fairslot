// Classification follows ARCHITECTURE.md §6b.3 (clarified 11/12/2026):
// - `outcome` comes from the receipt (or the RPC error / timeout when there is no receipt).
// - `feeAttribution` is a CONFIDENCE level for the fee evidence, never "who paid".
// - Who paid is decided by numbers: for a reverted 0x53 tx with a payer, the session key K
//   debited exactly gasUsed × effectiveGasPrice ⇒ the sponsor declined; K debited nothing ⇒
//   the sponsor approved and the app reverted; anything else ⇒ UNKNOWN.

export type Outcome = "SUCCESS" | "REVERTED" | "RPC_REJECTED" | "TIMEOUT" | "UNKNOWN";
export type FeeAttribution = "SPONSOR_RESERVED" | "INFERRED_FROM_BALANCE" | "UNKNOWN";
export type Classification =
  | "RPC_REJECTED"
  | "TIMEOUT"
  | "SPONSOR_DECLINED"
  | "APPROVED_APP_REVERT"
  | "APP_REVERT_SELF_PAID"
  | "SUCCESS"
  | "UNKNOWN";

export const VOUCHER_SPONSOR = "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3";
export function payerLabel(payer: string | null | undefined): string | null {
  if (!payer) return null;
  return payer.toLowerCase() === VOUCHER_SPONSOR
    ? `FairSlotVoucherSponsor (${payer})` : "designated sponsor (tx field)";
}

export interface ClassifyInput {
  rpcErrorCode?: number;
  timedOut?: boolean;
  receiptStatus?: number;
  txType?: string;
  payer?: string | null;
  // Balance of the sender (session key K) at block N−1 and N. Whole-block scope.
  senderBalanceBefore?: bigint;
  senderBalanceAfter?: bigint;
  gasUsed?: bigint;
  effectiveGasPrice?: bigint;
  // Sponsor-side quota evidence (e.g. ChallengeSponsor remainingBudgetWei of K), read by the caller.
  sponsorApproved?: boolean;
  remainingBudgetBefore?: bigint;
  remainingBudgetAfter?: bigint;
  gasLimit?: bigint;
  maxFeePerGas?: bigint;
  // Isolation evidence for K in block N: its nonce moved by exactly one, and no other tx in the
  // block was sent to K. Without both, a whole-block balance delta cannot be attributed to this tx.
  senderNonceBefore?: bigint;
  senderNonceAfter?: bigint;
  otherTransactionsToSender?: boolean;
}

export interface ClassificationResult {
  outcome: Outcome;
  feeAttribution: FeeAttribution;
  classification: Classification;
  reason: string;
  rpcErrorCode?: number;
  attributionLabel?: string;
}

const INFERRED_LABEL = "inferred from whole-block balance; internal transfers cannot be excluded on this RPC";
const RESERVED_LABEL = "sponsor reservation recorded; not an actual fee debit";

function outcomeOf(input: ClassifyInput): Outcome {
  // A mined receipt is stronger than a stale timeout flag or an earlier RPC error.
  if (input.receiptStatus === 1) return "SUCCESS";
  if (input.receiptStatus === 0) return "REVERTED";
  if (input.rpcErrorCode !== undefined) return "RPC_REJECTED";
  if (input.timedOut) return "TIMEOUT";
  return "UNKNOWN";
}

function isSponsoredTx(input: ClassifyInput): boolean {
  return input.txType === "0x53" && input.payer != null;
}

function hasSponsorReservation(input: ClassifyInput): boolean {
  const { remainingBudgetBefore, remainingBudgetAfter, gasLimit, maxFeePerGas } = input;
  if (!isSponsoredTx(input) || input.sponsorApproved !== true) return false;
  if (remainingBudgetBefore === undefined || remainingBudgetAfter === undefined) return false;
  if (gasLimit === undefined || maxFeePerGas === undefined) return false;
  // Quota drops by the reservation (gasLimit × maxFee), not by the fee actually paid.
  return remainingBudgetBefore - remainingBudgetAfter === gasLimit * maxFeePerGas;
}

function senderIsolated(input: ClassifyInput): boolean {
  const { senderNonceBefore, senderNonceAfter } = input;
  if (senderNonceBefore === undefined || senderNonceAfter === undefined) return false;
  return senderNonceAfter === senderNonceBefore + 1n && input.otherTransactionsToSender === false;
}

function hasBalanceEvidence(input: ClassifyInput): boolean {
  return (
    isSponsoredTx(input) &&
    input.senderBalanceBefore !== undefined &&
    input.senderBalanceAfter !== undefined &&
    senderIsolated(input)
  );
}

function attributionOf(input: ClassifyInput): FeeAttribution {
  if (hasSponsorReservation(input)) return "SPONSOR_RESERVED";
  if (hasBalanceEvidence(input)) return "INFERRED_FROM_BALANCE";
  return "UNKNOWN";
}

// Who paid for a reverted sponsored tx, decided by numbers (§6b.3).
function revertedSponsoredClassification(input: ClassifyInput, attribution: FeeAttribution): Classification {
  if (attribution === "SPONSOR_RESERVED") return "APPROVED_APP_REVERT";
  if (attribution !== "INFERRED_FROM_BALANCE") return "UNKNOWN";
  if (input.gasUsed === undefined || input.effectiveGasPrice === undefined) return "UNKNOWN";
  const senderPaid = input.senderBalanceBefore! - input.senderBalanceAfter!;
  if (senderPaid === input.gasUsed * input.effectiveGasPrice) return "SPONSOR_DECLINED";
  if (senderPaid === 0n) return "APPROVED_APP_REVERT";
  return "UNKNOWN";
}

function classificationOf(input: ClassifyInput, outcome: Outcome, attribution: FeeAttribution): Classification {
  if (outcome === "SUCCESS" || outcome === "RPC_REJECTED" || outcome === "TIMEOUT") return outcome;
  if (outcome !== "REVERTED" || input.txType === undefined) return "UNKNOWN";
  if (input.txType !== "0x53") return "APP_REVERT_SELF_PAID";
  if (!input.payer) return "UNKNOWN";
  return revertedSponsoredClassification(input, attribution);
}

export function classifyTx(input: ClassifyInput): ClassificationResult {
  const outcome = outcomeOf(input);
  const feeAttribution = attributionOf(input);
  const classification = classificationOf(input, outcome, feeAttribution);
  const attributionLabel =
    feeAttribution === "INFERRED_FROM_BALANCE" ? INFERRED_LABEL
    : feeAttribution === "SPONSOR_RESERVED" ? RESERVED_LABEL
    : undefined;
  return {
    outcome,
    feeAttribution,
    classification,
    reason:
      classification === "UNKNOWN"
        ? "Receipt exists but fee attribution lacks sufficient evidence."
        : `Execution outcome: ${outcome}.`,
    ...(input.rpcErrorCode === undefined ? {} : { rpcErrorCode: input.rpcErrorCode }),
    ...(attributionLabel ? { attributionLabel } : {}),
  };
}

export function legacyClassification(result: ClassificationResult): Classification {
  return result.classification;
}
