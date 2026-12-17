import type { ReactNode } from "react";
import { Check, ExternalLink } from "lucide-react";
import { config, IS_MOCK } from "../config";
import { formatTime } from "../ui/format";
import type { TxKind, TxStatus } from "../ui/bookingEvidence";
import { ResultCopyField } from "./ResultCopyField";
import { Badge, Card } from "./ui";

/** Common on-chain result for booking, cancellation, and rating. Callers must verify proof before confirmed. */
export interface TxOutcomeProps {
  kind: TxKind;
  status: TxStatus;
  title: string;
  summary: ReactNode;
  blockNumber?: string | null;
  blockTime?: string | null; // Unix seconds from the matching receipt block.
  txHash?: string | null;
  bookingId?: string | null;
  feeLine: string;
  sponsorLine: string;
  details?: ReactNode;
  actions?: ReactNode;
  copied: string;
  onCopy: (value: string) => void;
}

const labels: Record<TxStatus, string> = {
  pending: "Sent · awaiting confirmation", checking: "Checking transaction result",
  confirmed: "Confirmed", unknown: "Confirmation unknown", failed: "Transaction failed",
};

export function TxOutcome(props: TxOutcomeProps) {
  const { status, kind, txHash, blockNumber, blockTime, copied, onCopy } = props;
  const seconds = blockTime && /^\d+$/.test(blockTime) ? Number(blockTime) : NaN;
  const readableTime = Number.isSafeInteger(seconds) && seconds >= 0
    ? formatTime(seconds) : "Time not read";
  return <Card className={`result-card tx-outcome tx-${status}`} aria-label={`${kind} transaction outcome`}>
    <div className="tx-status-row">
      <Badge className={`tx-status tx-status-${status}`}>
        {status === "confirmed" && <Check size={15} strokeWidth={3} aria-hidden="true" />}
        {IS_MOCK && status === "confirmed" ? "Mock chain · Confirmed" : labels[status]}
      </Badge>
      {txHash && <a className="result-explorer" href={`${config.explorerUrl}/tx/${txHash}`}
        target="_blank" rel="noopener noreferrer">View transaction on Pharosscan
        <ExternalLink size={15} aria-hidden="true" /></a>}
    </div>
    <h3>{props.title}</h3>
    <div className="sr-status" role="status" aria-live="polite">{props.title}</div>
    <div className="result-summary">{props.summary}</div>
    <dl className="tx-block-facts">
      <div><dt>Block</dt><dd>{blockNumber ?? "Not read"}</dd></div>
      <div><dt>Block time</dt><dd>{readableTime}</dd></div>
    </dl>
    <div className="result-identifiers">
      <ResultCopyField label="Transaction hash" value={txHash} copied={copied} onCopy={onCopy} />
      {props.bookingId && <ResultCopyField label="Booking ID" value={props.bookingId}
        copied={copied} onCopy={onCopy} />}
    </div>
    <div className="tx-fee" aria-label="Network fee">
      <p>{props.feeLine}</p><p>{props.sponsorLine}</p>
    </div>
    {props.actions && <div className="result-actions">{props.actions}</div>}
    {props.details}
  </Card>;
}
