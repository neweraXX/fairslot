import { ChevronDown, Copy } from "lucide-react";
import type { TxEvidence } from "@sdk/evidence";
import type { Hex } from "viem";
import { useBookedTimestamp } from "../hooks/useBookedTimestamp";
import { formatPros, formatSusd, formatTime, formatWei } from "../ui/format";
import { isConfirmedOutcome, networkFeeCopy, outcomeStatus } from "../ui/bookingEvidence";
import { TxOutcome } from "./TxOutcome";
import { ResultCopyField } from "./ResultCopyField";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui";

function TechnicalDetails({ evidence, copied, onCopy }: {
  evidence: TxEvidence; copied: string; onCopy: (value: string) => void;
}) {
  const raw = JSON.stringify(evidence, (_key, value) =>
    typeof value === "bigint" ? value.toString() : value, 2);
  return <Collapsible className="result-technical">
    <CollapsibleTrigger>Technical details <ChevronDown size={16} aria-hidden="true" /></CollapsibleTrigger>
    <CollapsibleContent>
      <dl className="result-facts">
        <div><dt>Your sUSD balance, whole block</dt><dd>{formatSusd(evidence.ownerTokenBalanceBefore)} →
          {" "}{formatSusd(evidence.ownerTokenBalanceAfter)}</dd></div>
        <div><dt>Your PROS balance, whole block</dt><dd>{formatPros(evidence.ownerBalanceBefore)} →
          {" "}{formatPros(evidence.ownerBalanceAfter)}</dd></div>
        <div><dt>Payer field</dt><dd>{evidence.payerField ?? "Not read"}</dd></div>
        <div><dt>Designated sponsor</dt><dd>{evidence.payer ?? "Not read"}</dd></div>
        <div><dt>Fee reservation upper bound</dt>
          <dd>{formatWei(evidence.reservationUpperBoundWei)}</dd></div>
        <div><dt>Fee attribution</dt><dd>{evidence.feeAttribution === "INFERRED_FROM_BALANCE"
          ? "Inferred from whole-block balance; internal transfers cannot be excluded on this RPC."
          : evidence.feeAttribution === "SPONSOR_RESERVED" ? "Sponsor reservation recorded; actual fee debit unknown."
            : "Unknown. Available evidence cannot attribute the network fee."}</dd></div>
      </dl>
      <Button variant="ghost" onClick={() => onCopy(raw)}>
        <Copy size={15} aria-hidden="true" />{copied === raw ? "Copied" : "Copy evidence JSON"}
      </Button>
      <pre>{raw}</pre>
    </CollapsibleContent>
  </Collapsible>;
}

export function CancelEvidence({ hash, evidence, copied, onCopy, bookedAt, bookingId, requestedAt }: {
  hash: Hex; evidence: TxEvidence; copied: string; onCopy: (value: string) => void;
  bookedAt?: bigint | null; bookingId?: Hex; requestedAt?: number | null;
}) {
  const chainBookedAt = useBookedTimestamp(bookingId, evidence.blockNumber);
  const event = evidence.events?.find((item) => item.name === "CustomerCancelled");
  const transfer = evidence.events?.find((item) => item.name === "Transfer" &&
    String(item.args.to).toLowerCase() === String(event?.args.owner).toLowerCase());
  const owner = typeof event?.args.owner === "string" ? event.args.owner : undefined;
  const expected = { kind: "cancel" as const, hash, bookingId, owner };
  const amount = transfer ? formatSusd(String(transfer.args.value)) : "unknown";
  const confirmed = !!bookingId && !!owner && !!transfer && amount !== "unknown" &&
    isConfirmedOutcome(evidence, expected);
  const status = outcomeStatus(evidence, expected, undefined, confirmed);
  const title = status === "confirmed" ? `Cancelled and refunded ${amount} sUSD`
    : status === "failed" ? "Cancellation transaction failed"
      : status === "checking" ? "Checking refund result" : "Refund status unknown";
  const fees = networkFeeCopy(evidence, owner);
  return <TxOutcome kind="cancel" status={status} title={title} copied={copied} onCopy={onCopy}
    txHash={hash} bookingId={bookingId} blockNumber={evidence.blockNumber}
    blockTime={evidence.blockTimestamp} {...fees}
    summary={<>
      <p className="result-intro">{confirmed ? "The refund was confirmed on-chain."
        : "A matching cancellation event and receipt are required before showing a refund."}</p>
      {confirmed && <ResultCopyField label="Refund to" value={owner}
        copied={copied} onCopy={onCopy} />}
      <ol className="manage-timeline">
        <li><strong>Booked</strong><span>{bookedAt || chainBookedAt
          ? formatTime(Number(bookedAt ?? chainBookedAt)) : "unknown"}</span></li>
        <li><strong>Sent</strong><span>{requestedAt ? formatTime(requestedAt / 1000) : "unknown"}</span></li>
        <li><strong>{confirmed ? "Refunded" : "Refund not verified"}</strong>
          <span>{evidence.blockTimestamp ? formatTime(Number(evidence.blockTimestamp)) : "Time not read"}</span></li>
      </ol>
    </>}
    details={<TechnicalDetails evidence={evidence} copied={copied} onCopy={onCopy} />} />;
}
