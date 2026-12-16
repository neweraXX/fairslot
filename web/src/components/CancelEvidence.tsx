import { useEffect, useState } from "react";
import { Check, ChevronDown, Copy, ExternalLink } from "lucide-react";
import type { TxEvidence } from "@sdk/evidence";
import type { Hex } from "viem";
import { publicClient } from "../lib/chain";
import { config } from "../config";
import { useBookedTimestamp } from "../hooks/useBookedTimestamp";
import { formatPros, formatSusd, formatTime } from "../ui/format";
import { ResultCopyField } from "./ResultCopyField";
import { Badge, Button, Card, Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui";

function attribution(level: TxEvidence["feeAttribution"]): string {
  if (level === "INFERRED_FROM_BALANCE") {
    return "inferred from whole-block balance; internal transfers cannot be excluded on this RPC";
  }
  if (level === "SPONSOR_RESERVED") return "sponsor reservation recorded; actual fee debit unknown";
  return "unknown; available evidence cannot attribute the network fee";
}

function TechnicalDetails({ evidence, copied, onCopy }: {
  evidence: TxEvidence; copied: string; onCopy: (value: string) => void;
}) {
  const raw = JSON.stringify(evidence, (_key, value) =>
    typeof value === "bigint" ? value.toString() : value, 2);
  return <Collapsible className="result-technical">
    <CollapsibleTrigger>Technical details <ChevronDown size={16} aria-hidden="true" /></CollapsibleTrigger>
    <CollapsibleContent>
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
  const [refundedAt, setRefundedAt] = useState<bigint | null>(null);
  const chainBookedAt = useBookedTimestamp(bookingId, evidence.blockNumber);
  useEffect(() => {
    if (!evidence.blockNumber) return;
    let active = true;
    void publicClient.getBlock({ blockNumber: BigInt(evidence.blockNumber) })
      .then((block) => { if (active) setRefundedAt(block.timestamp); })
      .catch(() => { if (active) setRefundedAt(null); });
    return () => { active = false; };
  }, [evidence.blockNumber]);
  const valid = evidence.validity === "VALID" && evidence.status === 1 &&
    evidence.eventStatus === "MATCHED" && evidence.events?.some(
      (event) => event.name === "CustomerCancelled");
  return <Card className="result-card manage-result" aria-label="Cancellation refund evidence">
    <Badge className="result-confirmed"><Check size={15} aria-hidden="true" />
      {valid ? "Refunded" : "Refund status unknown"}</Badge>
    <h3>{valid ? "Cancellation receipt" : "Cancellation needs verification"}</h3>
    <p className="result-intro">{valid
      ? "The refund was confirmed on-chain."
      : "A matching cancellation event and receipt are required before showing a refund."}</p>
    <ol className="manage-timeline">
      <li><strong>Booked</strong><span>{bookedAt || chainBookedAt
        ? formatTime(Number(bookedAt ?? chainBookedAt)) : "unknown"}</span></li>
      <li><strong>Cancel requested</strong><span>{requestedAt ? formatTime(requestedAt / 1000) : "unknown"}</span></li>
      <li><strong>Refunded</strong><span>{refundedAt ? formatTime(Number(refundedAt)) : "unknown"}</span></li>
    </ol>
    <section className="result-block result-payment" aria-label="Customer refund evidence">
      <h4>Your wallet after the refund</h4>
      <dl className="result-facts">
        <div><dt>Your sUSD balance</dt><dd>{formatSusd(evidence.ownerTokenBalanceBefore)} →
          {" "}{formatSusd(evidence.ownerTokenBalanceAfter)}</dd></div>
        <div><dt>Your PROS balance</dt><dd>{formatPros(evidence.ownerBalanceBefore)} →
          {" "}{formatPros(evidence.ownerBalanceAfter)}</dd></div>
      </dl>
    </section>
    <section className="result-block">
      <h4>Network fee</h4>
      <dl className="result-facts">
        <div><dt>Network payer</dt><dd>{evidence.payerField ?? "unknown"}</dd></div>
        <div><dt>Fee attribution</dt><dd>{attribution(evidence.feeAttribution)}</dd></div>
      </dl>
      <ResultCopyField label="Transaction hash" value={hash} copied={copied} onCopy={onCopy} />
      <a className="result-explorer" href={`${config.explorerUrl}/tx/${hash}`}
        target="_blank" rel="noopener noreferrer">View transaction on Pharosscan
        <ExternalLink size={15} aria-hidden="true" /></a>
    </section>
    <TechnicalDetails evidence={evidence} copied={copied} onCopy={onCopy} />
  </Card>;
}
