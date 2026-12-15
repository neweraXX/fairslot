import type { Hex } from "viem";
import { Badge, Button } from "../components/ui";
import { BookingResult } from "./BookingResult";
import { ManageBooking } from "./ManageBooking";
import type { Slot } from "../ui/format";

export const fixtureStates = [
  "A-loading", "A-empty", "A-relay-error", "4001", "4100", "4902",
  "429", "503", "preflight-BLOCK", "SPONSOR_DECLINED",
  "APPROVED_APP_REVERT", "TIMEOUT", "UNKNOWN", "slot-taken",
  "offer-expired", "pending", "confirmed", "FUNDED", "CUSTOMER_CANCELLED",
  "SHOP_CANCELLED", "SETTLED", "activation-pending", "offer-revoked",
  "permit-expired", "K-lost", "account-changed", "sponsor-out",
  "history-failed", "receipt-missing-event",
];

export function failureText(reason: string) {
  const messages: Record<string, string> = {
    UserRejected: "You declined the signature. Your selected time is still available.",
    Unauthorized: "Wallet access is not authorized. Reconnect the wallet.",
    ChainNotAdded: "Add Pharos Atlantic in your wallet, then retry.",
    RelayBusy: "Setup service busy. Retry in a moment.",
    PreflightBlocked: "Preflight blocked this transaction. No transaction was sent.",
    SPONSOR_DECLINED: "The sponsor declined this transaction. Check evidence before retrying.",
    APPROVED_APP_REVERT: "The contract rejected this transaction. See the named contract error.",
    TIMEOUT: "Confirmation unknown. Check the transaction hash before resending.",
    UNKNOWN: "Transaction outcome unknown. Check the hash and nonce.",
    OfferExpired: "This offer expired. Refresh available times.",
    SlotTaken: "This slot was just taken. Refresh available times.",
    AccountChanged: "Wallet account or chain changed. Rebuild the confirmation before continuing.",
  };
  return messages[reason] ?? reason;
}

export function States({ state }: { state: string }) {
  const slot: Slot = {
    id: "room-1",
    room: "Treatment room 1",
    start: 1_800_000_000,
    end: 1_800_001_800,
    cancelBy: 1_799_998_800,
    offerHash: `0x${"c".repeat(64)}` as Hex,
  };
  if (state === "A-loading") {
    return (
      <>
        <Badge>Fixture · A loading</Badge>
        <div className="skeleton-list" aria-label="Loading available times">
          <div /><div /><div />
        </div>
      </>
    );
  }
  if (state === "A-empty") {
    return (
      <>
        <Badge>Fixture · A empty</Badge>
        <div className="empty-state">
          <h3>No times are available right now</h3>
          <ul>
            <li>Another guest may have booked these rooms.</li>
            <li>New offers appear when the setup service wakes.</li>
            <li>Refresh to check for an updated list.</li>
          </ul>
          <Button variant="secondary">Refresh times</Button>
        </div>
      </>
    );
  }
  if (state === "A-relay-error") {
    return (
      <>
        <Badge>Fixture · A relay error</Badge>
        <div className="inline-error">
          <strong>Setup service is unavailable.</strong>
          <span>Retry in a moment to load verified offers.</span>
          <Button variant="secondary">Retry</Button>
        </div>
      </>
    );
  }
  if (state === "confirmed") {
    return (
      <>
        <Badge>Fixture · D result</Badge>
        <BookingResult
          bookingId={`0x${"b".repeat(64)}` as Hex}
          owner="0x1111111111111111111111111111111111111111"
          slot={slot}
          onCopy={() => undefined}
          copied=""
          mock
        />
      </>
    );
  }
  if (["FUNDED", "CUSTOMER_CANCELLED", "SHOP_CANCELLED", "SETTLED"].includes(state)) {
    return (
      <>
        <Badge>Fixture · E management</Badge>
        <ManageBooking
          state={state}
          record={null}
          latestTimestamp={null}
          wallet={null}
          id={`0x${"b".repeat(64)}`}
          onCopy={() => undefined}
          copied=""
          onCancelled={() => undefined}
        />
      </>
    );
  }
  return <StateMessage state={state} />;
}

function StateMessage({ state }: { state: string }) {
  const messages: Record<string, string> = {
    "4001": "You declined the signature. Your selected time is still available; try signing again.",
    "4100": "missing — browser adapter has a permission retry branch; second denial remains generic.",
    "4902": "Atlantic is added once, then the wallet chain is switched.",
    "429": "Setup service busy. Retry after the Retry-After delay.",
    "503": "Setup service busy. Retry after the Retry-After delay.",
    "preflight-BLOCK": "Preflight blocked this transaction. The sender must not broadcast.",
    SPONSOR_DECLINED:
      "The sponsor declined this transaction. No retry was sent. " +
      "Check the hash and nonce before trying again.",
    APPROVED_APP_REVERT: "The contract rejected the approved transaction. Contract error details: unknown.",
    TIMEOUT: "Confirmation unknown. Check the transaction hash before resending.",
    UNKNOWN: "Transaction outcome unknown. Check the transaction hash and K nonce before resending.",
    "slot-taken": "This slot was just taken. Refresh the available times.",
    "offer-expired": "This offer has expired. Refresh the list to get a new offer.",
    pending: "Confirming… transaction receipt is still pending. No success state is shown.",
    "activation-pending": "Activation status is pending or unknown. Do not assume K was not funded.",
    "offer-revoked": "missing — offer revocation is not read by the web build.",
    "permit-expired": "missing — live Permit deadline handling is not connected.",
    "K-lost": "missing — recovery with a new K is not connected.",
    "account-changed":
      "Wallet account or chain changed. Rebuild intent before broadcast. " +
      "Keep watching the original hash after broadcast.",
    "sponsor-out": "missing — live sponsor funding checks are not connected.",
    "history-failed": "Transaction history read failed. Evidence remains unknown.",
    "receipt-missing-event": "Receipt found without matching Booked event. Booking status is unknown.",
  };
  return (
    <div className="fixture">
      <Badge>Fixture · {state}</Badge>
      <h2>{state === "4001" ? "Signature declined" : state}</h2>
      <p>{messages[state] ?? "missing — no production branch is implemented for this state."}</p>
      <p className="muted">
        Fixture only. Address: 0x1111111111111111111111111111111111111111 ·
        Hash: 0x{"a".repeat(64)}
      </p>
      <p>Pending states remain static and do not sign or contact RPC.</p>
    </div>
  );
}
