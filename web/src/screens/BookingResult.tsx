import { Copy } from "lucide-react";
import type { Address, Hex } from "viem";
import { Badge, Button, Card } from "../components/ui";
import { SummaryRow } from "../components/SummaryRow";
import type { FlowState } from "../lib/flows/types";
import { formatTime, shortValue, type Slot } from "../ui/format";
import { navigate } from "../router";
import { IS_MOCK } from "../config";

export function BookingResult({
  bookingId,
  owner,
  slot,
  onCopy,
  copied,
  mock = false,
  evidence,
  hash,
  depositHeld = "unknown",
}: {
  bookingId: Hex;
  owner?: Address;
  slot: Slot;
  onCopy: (value: string) => void;
  copied: string;
  mock?: boolean;
  evidence?: FlowState["evidence"];
  hash?: Hex;
  depositHeld?: string;
}) {
  const encodedEvidence = JSON.stringify(
    evidence ?? null,
    (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    2,
  );
  return (
    <Card className="result-card">
      <Badge className="status-badge">
        {IS_MOCK ? "Mock chain result" : "Confirmed"}
      </Badge>
      <h3>{IS_MOCK ? "Mock chain booking confirmed" : "Booking confirmed"}</h3>
      {mock && (
        <p className="warning-copy">
          This receipt belongs to the in-memory test chain.
        </p>
      )}
      <dl className="summary-list">
        <SummaryRow label="Time" value={formatTime(slot.start)} />
        <SummaryRow label="Owner" value={owner ?? "unknown"} mono />
        <SummaryRow label="Deposit held" value={depositHeld} />
        <SummaryRow label="Cancel by" value={formatTime(slot.cancelBy)} />
        <SummaryRow label="Booking ID" value={shortValue(bookingId)} mono />
        <SummaryRow label="Network payer" value={evidence?.payerField ?? "unknown"} />
        <SummaryRow label="Fee attribution" value={evidence?.feeAttribution ?? "unknown"} />
        <SummaryRow label="K balance before" value={evidence?.senderBalanceBefore ?? "unknown"} />
        <SummaryRow label="K balance after" value={evidence?.senderBalanceAfter ?? "unknown"} />
      </dl>
      <div className="mono-copy">
        <code>{bookingId}</code>
        <Button variant="ghost" aria-label="Copy booking ID" onClick={() => onCopy(bookingId)}>
          <Copy size={16} />
          {copied === bookingId ? "Copied" : "Copy"}
        </Button>
      </div>
      <h4>Who paid the network fee</h4>
      <p className="muted">{evidence?.classifierReason ?? "Fee evidence is unknown."}</p>
      {hash && (
        <div className="mono-copy">
          <code>{hash}</code>
          <Button variant="ghost" aria-label="Copy transaction hash" onClick={() => onCopy(hash)}>
            <Copy size={16} />
            {copied === hash ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
      <details>
        <summary>Transaction evidence</summary>
        <pre>{encodedEvidence}</pre>
      </details>
      <Button variant="secondary" onClick={() => navigate(`booking/${bookingId}`)}>
        Manage booking
      </Button>
    </Card>
  );
}
