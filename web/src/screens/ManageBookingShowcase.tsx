import type { TxEvidence } from "@sdk/evidence";
import type { WalletConnection } from "../lib/wallet/types";
import type { FlowState } from "../lib/flows/types";
import { ManageBookingPage } from "./ManageBookingPage";

const bookingId = `0x${"b".repeat(64)}` as const;
const hash = `0x${"a".repeat(64)}` as const;
const owner = "0x1111111111111111111111111111111111111111" as const;
const other = "0x2222222222222222222222222222222222222222" as const;
const wallet = { address: owner } as unknown as WalletConnection;
const wrongWallet = { address: other } as unknown as WalletConnection;

function refundEvidence(): TxEvidence {
  return {
    hash, blockNumber: null, status: 1, validity: "VALID", eventStatus: "MATCHED",
    events: [{ name: "CustomerCancelled", address: owner, args: { bookingId, owner } }],
    ownerTokenBalanceBefore: "45000000", ownerTokenBalanceAfter: "50000000",
    ownerBalanceBefore: "0", ownerBalanceAfter: "0",
    payerField: "designated sponsor (tx field)", feeAttribution: "INFERRED_FROM_BALANCE",
  } as unknown as TxEvidence;
}

export function ManageBookingShowcase({ mode }: { mode: string }) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const ratingMode = mode.startsWith("manage-rate-after-") ? mode.slice("manage-rate-after-".length) : null;
  const ratingFlow: FlowState = ratingMode === "sending" ? { step: "sending" }
    : ratingMode === "success" ? { step: "confirmed", hash }
      : ratingMode === "error" ? { step: "failed", reason: "UNKNOWN", hash }
        : { step: "idle" };
  const refunded = mode === "manage-refunded";
  const disconnected = mode === "manage-disconnected";
  const expired = mode === "manage-expired";
  const stale = mode === "manage-stale";
  const pending = mode === "manage-pending";
  const flow: FlowState = refunded ? {
    step: "confirmed", hash, bookingId, evidence: refundEvidence(),
  } : pending ? { step: "confirming", hash } : { step: "idle" };
  return <ManageBookingPage headingRef={() => undefined}
    state={refunded ? "CUSTOMER_CANCELLED" : "FUNDED"}
    record={{ owner, state: refunded ? 2 : 1, rated: ratingMode === "rated",
      shop: other, amount: 5_000_000n,
      cancelBy: expired ? now - 60n : now + 1800n,
      end: ratingMode === "early" || !ratingMode ? now + 4800n : now - 300n }}
    latestTimestamp={stale ? now - 120n : now}
    blockNumber={34_298_673n}
    wallet={disconnected ? null : mode === "manage-wrong-wallet" ? wrongWallet : wallet}
    wallets={[]} connect={async () => undefined} id={bookingId}
    onCopy={() => undefined} copied="" onCancelled={() => undefined}
    onRefresh={() => undefined} onCheck={() => undefined} flow={flow}
    bookedAt={now - 900n} requestedAt={Number(now - 30n) * 1000}
    rating={ratingMode ? { flow: ratingFlow, stars: ratingMode === "empty" || ratingMode === "early" ? 0 : 4,
      comment: ratingMode === "selected" ? "A smooth visit." : "",
      onStars: () => undefined, onComment: () => undefined, onSubmit: () => undefined,
      onCheck: () => undefined, ratedStars: ratingMode === "rated" ? 4 : undefined } : undefined} />;
}
