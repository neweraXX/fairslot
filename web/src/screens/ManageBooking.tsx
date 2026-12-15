import { Copy } from "lucide-react";
import type { Address } from "viem";
import { Badge, Button, Card } from "../components/ui";
import { SummaryRow } from "../components/SummaryRow";
import type { BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { formatTime, shortValue } from "../ui/format";

export function ManageBooking({
  state,
  record,
  latestTimestamp,
  wallet,
  id,
  onCopy,
  copied,
  onCancelled,
}: {
  state: string;
  record: BookingRecord | null;
  latestTimestamp: bigint | null;
  wallet: WalletConnection | null;
  id: string;
  onCopy: (value: string) => void;
  copied: string;
  onCancelled: () => void;
}) {
  const ownerMatches =
    !!wallet &&
    !!record &&
    record.owner.toLowerCase() === wallet.address.toLowerCase();
  const beforeDeadline =
    latestTimestamp !== null && !!record && latestTimestamp < record.cancelBy;
  const canCancel = state === "FUNDED" && ownerMatches && beforeDeadline;
  const nearDeadline =
    beforeDeadline &&
    record !== null &&
    record.cancelBy - latestTimestamp! < 120n;
  const refundAddress = wallet?.address ?? record?.owner ?? "unknown";
  const cancel = () => {
    if (!canCancel || !record) return;
    const amount = `${Number(record.amount) / 1_000_000} sUSD`;
    const prompt = `Cancel this booking and refund ${amount} to ${refundAddress}?`;
    if (window.confirm(prompt)) onCancelled();
  };
  return (
    <Card>
      <Badge>{state}</Badge>
      <p>Booking state is read from the latest chain read.</p>
      <div className="mono-copy">
        <code>{shortValue(id)}</code>
        <Button variant="ghost" aria-label="Copy booking ID" onClick={() => onCopy(id)}>
          <Copy size={16} />
          {copied === id ? "Copied" : "Copy"}
        </Button>
      </div>
      {record && (
        <dl className="summary-list">
          <SummaryRow label="Deposit" value={`${Number(record.amount) / 1_000_000} sUSD`} />
          <SummaryRow label="Refund to" value={record.owner as Address} mono />
          <SummaryRow label="Free cancellation until" value={formatTime(Number(record.cancelBy))} />
        </dl>
      )}
      {nearDeadline && (
        <p className="warning-copy">Less than two minutes remain to cancel.</p>
      )}
      <Button disabled={!canCancel} onClick={cancel}>
        Cancel &amp; refund {record ? `${Number(record.amount) / 1_000_000} sUSD` : "deposit"}
      </Button>
      {!record && <p className="muted">Booking details could not be read from the chain.</p>}
      {state === "SHOP_CANCELLED" && <p>The shop cancelled this booking.</p>}
      {state === "SETTLED" && <p>This booking has settled.</p>}
      {state === "CUSTOMER_CANCELLED" && <p>This booking was cancelled and refunded.</p>}
    </Card>
  );
}
