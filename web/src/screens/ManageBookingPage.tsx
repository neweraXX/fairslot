import { CancelEvidence } from "../components/CancelEvidence";
import { ManageBooking } from "./ManageBooking";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { navigate } from "../router";

export function ManageBookingPage({
  headingRef,
  state,
  record,
  latestTimestamp,
  wallet,
  id,
  onCopy,
  copied,
  onCancelled,
  flow,
}: {
  headingRef: (node: HTMLHeadingElement | null) => void;
  state: string;
  record: BookingRecord | null;
  latestTimestamp: bigint | null;
  wallet: WalletConnection | null;
  id: string;
  onCopy: (value: string) => void;
  copied: string;
  onCancelled: () => void;
  flow: FlowState;
}) {
  return (
    <section className="full-column">
      <button className="back-link" onClick={() => navigate("")}>
        Back to shop
      </button>
      <h1 ref={headingRef} tabIndex={-1}>Manage your booking</h1>
      <ManageBooking
        state={state}
        record={record}
        latestTimestamp={latestTimestamp}
        wallet={wallet}
        id={id}
        onCopy={onCopy}
        copied={copied}
        onCancelled={onCancelled}
      />
      {flow.step === "confirmed" && flow.hash && flow.evidence && (
        <CancelEvidence
          hash={flow.hash}
          evidence={flow.evidence}
          copied={copied}
          onCopy={onCopy}
        />
      )}
    </section>
  );
}
