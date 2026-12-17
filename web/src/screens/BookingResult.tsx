import { ChevronDown, Copy } from "lucide-react";
import type { Address, Hex } from "viem";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui";
import { TxOutcome } from "../components/TxOutcome";
import type { FlowState } from "../lib/flows/types";
import { formatPros, formatSusd, formatTime, formatWei, type Slot } from "../ui/format";
import { isConfirmedOutcome, networkFeeCopy, outcomeStatus } from "../ui/bookingEvidence";
import { navigate } from "../router";

export interface BookingResultProps {
  bookingId: Hex;
  owner?: Address;
  slot: Slot;
  onCopy: (value: string) => void;
  copied: string;
  evidence?: FlowState["evidence"];
  hash?: Hex;
  depositHeld?: string;
}

function TechnicalDetails({ evidence, copied, onCopy }: Pick<BookingResultProps,
  "evidence" | "copied" | "onCopy">) {
  const raw = JSON.stringify(evidence ?? null,
    (_key, value) => typeof value === "bigint" ? value.toString() : value, 2);
  return <Collapsible className="result-technical">
    <CollapsibleTrigger>Technical details <ChevronDown size={16} aria-hidden="true" /></CollapsibleTrigger>
    <CollapsibleContent>
      {evidence && <dl className="result-facts">
        <div><dt>Your PROS balance, whole block</dt><dd>{formatPros(evidence.ownerBalanceBefore)} →
          {" "}{formatPros(evidence.ownerBalanceAfter)}</dd></div>
        <div><dt>Your sUSD balance, whole block</dt><dd>{formatSusd(evidence.ownerTokenBalanceBefore)} →
          {" "}{formatSusd(evidence.ownerTokenBalanceAfter)}</dd></div>
        <div><dt>Session key K balance</dt><dd>{formatWei(evidence.senderBalanceBefore)} →
          {" "}{formatWei(evidence.senderBalanceAfter)}</dd></div>
        <div><dt>Payer field</dt><dd>{evidence.payerField ?? "Not read"}</dd></div>
        <div><dt>Designated sponsor</dt><dd>{evidence.payer ?? "Not read"}</dd></div>
        <div><dt>Fee reservation upper bound</dt>
          <dd>{formatWei(evidence.reservationUpperBoundWei)}</dd></div>
        <div><dt>Fee attribution</dt><dd>{evidence.feeAttribution === "INFERRED_FROM_BALANCE"
          ? "Inferred from whole-block balance; internal transfers cannot be excluded on this RPC."
          : evidence.feeAttribution === "SPONSOR_RESERVED"
            ? "Sponsor reservation recorded; this is not an actual fee debit."
            : "Unknown. Available evidence cannot attribute the network fee."}</dd></div>
      </dl>}
      <Button variant="ghost" onClick={() => onCopy(raw)}>
        <Copy size={15} aria-hidden="true" />{copied === raw ? "Copied" : "Copy evidence JSON"}
      </Button>
      <pre>{raw}</pre>
    </CollapsibleContent>
  </Collapsible>;
}

export function BookingResult(props: BookingResultProps) {
  const { bookingId, owner, slot, evidence, hash, copied, onCopy } = props;
  const expected = { kind: "book" as const, hash, bookingId, owner,
    start: slot.start, end: slot.end };
  const confirmed = !!owner && isConfirmedOutcome(evidence, expected);
  const status = outcomeStatus(evidence, expected, undefined, !!owner);
  const bookedEvent = confirmed ? evidence?.events?.find((event) => event.name === "Booked") : null;
  const eventDeposit = formatSusd(String(bookedEvent?.args.deposit ?? ""));
  const held = props.depositHeld && props.depositHeld !== "unknown" ? props.depositHeld :
    eventDeposit === "unknown" ? "unknown" : `${eventDeposit} sUSD`;
  const fees = networkFeeCopy(evidence, owner);
  const title = status === "confirmed" ? "Booking confirmed" : status === "failed"
    ? "Booking transaction failed" : status === "checking" ? "Checking booking result"
      : "Booking status unknown";
  const summary = status === "confirmed" ? <>
    <p className="result-intro">Your deposit is held for this booking.</p>
    <dl className="result-highlights">
      <div><dt>Booking time</dt><dd>{formatTime(slot.start)}</dd></div>
      <div><dt>Deposit held</dt><dd>{held}</dd></div>
      <div><dt>Free cancellation until</dt><dd>{formatTime(slot.cancelBy)}</dd></div>
    </dl>
  </> : <p className="result-intro">A successful receipt, matching booking event, and valid evidence
    are needed before this booking can be confirmed.</p>;
  return <TxOutcome kind="book" status={status} title={title} summary={summary}
    blockNumber={evidence?.blockNumber} blockTime={evidence?.blockTimestamp}
    txHash={hash ?? evidence?.hash} bookingId={bookingId} copied={copied} onCopy={onCopy}
    {...fees} details={<TechnicalDetails evidence={evidence} copied={copied} onCopy={onCopy} />}
    actions={confirmed ? <>
      <Button onClick={() => navigate(`booking/${bookingId}`)}>Manage booking</Button>
      <Button variant="secondary" onClick={() => navigate("")}>Book another time</Button>
    </> : undefined} />;
}
