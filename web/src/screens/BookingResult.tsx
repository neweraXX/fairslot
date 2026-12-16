import { Check, ChevronDown, Copy, ExternalLink } from "lucide-react";
import type { Address, Hex } from "viem";
import { Badge, Button, Card, Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui";
import { ResultCopyField } from "../components/ResultCopyField";
import type { FlowState } from "../lib/flows/types";
import { formatPros, formatSusd, formatTime, formatWei, type Slot } from "../ui/format";
import { navigate } from "../router";
import { config, IS_MOCK } from "../config";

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

function verifiedBooking(props: BookingResultProps): props is BookingResultProps & {
  owner: Address;
  evidence: NonNullable<FlowState["evidence"]>;
} {
  const { evidence, bookingId, owner, slot, hash } = props;
  if (!owner || !evidence || evidence.status !== 1 || evidence.validity !== "VALID" ||
    evidence.eventStatus !== "MATCHED" || (hash && evidence.hash.toLowerCase() !== hash.toLowerCase())) {
    return false;
  }
  return !!evidence.events?.some((event) => event.name === "Booked" &&
    String(event.args.bookingId).toLowerCase() === bookingId.toLowerCase() &&
    String(event.args.owner).toLowerCase() === owner.toLowerCase() &&
    String(event.args.start) === String(slot.start) &&
    String(event.args.end) === String(slot.end));
}

function feeExplanation(level: NonNullable<FlowState["evidence"]>["feeAttribution"]): string {
  if (level === "INFERRED_FROM_BALANCE") {
    return "Inferred from whole-block balance; internal transfers cannot be excluded on this RPC.";
  }
  if (level === "SPONSOR_RESERVED") {
    return "Sponsor reservation recorded; this is not an actual fee debit.";
  }
  return "Unknown. Available evidence cannot attribute the network fee.";
}

function TechnicalDetails({ evidence, copied, onCopy }: {
  evidence: FlowState["evidence"];
  copied: string;
  onCopy: (value: string) => void;
}) {
  const raw = JSON.stringify(evidence ?? null,
    (_key, value) => typeof value === "bigint" ? value.toString() : value, 2);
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

function PaymentEvidence({ evidence, owner }: {
  evidence: NonNullable<FlowState["evidence"]>;
  owner: Address;
}) {
  const prosBefore = formatPros(evidence.ownerBalanceBefore);
  const prosAfter = formatPros(evidence.ownerBalanceAfter);
  const walletDidNotSend = !!evidence.from && evidence.from.toLowerCase() !== owner.toLowerCase() &&
    evidence.ownerBalanceBefore !== null && evidence.ownerBalanceAfter !== null &&
    evidence.ownerBalanceBefore === evidence.ownerBalanceAfter;
  const paidZero = walletDidNotSend && prosBefore !== "unknown" && prosAfter !== "unknown";
  return <section className="result-block result-payment" aria-label="Customer payment evidence">
    <h4>{paidZero ? "You paid 0 PROS" : "PROS payment unknown"}</h4>
    <dl className="result-facts">
      <div><dt>Your PROS balance</dt><dd>{prosBefore} → {prosAfter}</dd></div>
      <div><dt>Your sUSD balance</dt><dd>{formatSusd(evidence.ownerTokenBalanceBefore)} →
        {" "}{formatSusd(evidence.ownerTokenBalanceAfter)}</dd></div>
    </dl>
    {walletDidNotSend && <p>Your wallet sent no transaction.</p>}
  </section>;
}

function NetworkFee({ evidence, hash, copied, onCopy }: {
  evidence: NonNullable<FlowState["evidence"]>;
  hash?: Hex;
  copied: string;
  onCopy: (value: string) => void;
}) {
  return <section className="result-block" aria-label="Network fee evidence">
    <h4>Who paid the network fee</h4>
    <dl className="result-facts">
      <div><dt>Network payer</dt><dd>{evidence.payerField ?? "unknown"}</dd></div>
      <div><dt>Fee attribution</dt><dd>{feeExplanation(evidence.feeAttribution)}</dd></div>
      <div><dt>Setup key K balance before / after</dt>
        <dd>{formatWei(evidence.senderBalanceBefore)} → {formatWei(evidence.senderBalanceAfter)}</dd></div>
    </dl>
    {evidence.payer && <ResultCopyField label="Designated sponsor" value={evidence.payer}
      copied={copied} onCopy={onCopy} />}
    {hash && <a className="result-explorer" href={`${config.explorerUrl}/tx/${hash}`}
      target="_blank" rel="noopener noreferrer">View transaction on Pharosscan
      <ExternalLink size={15} aria-hidden="true" /></a>}
  </section>;
}

export function BookingResult(props: BookingResultProps) {
  const { onCopy, copied, hash } = props;
  if (!verifiedBooking(props)) {
    return <Card className="result-card result-unverified">
      <Badge>Verification pending</Badge>
      <h3>Booking status unknown</h3>
      <p>Receipt or matching booking event evidence is unavailable. Check the transaction before treating
        this as confirmed.</p>
      {hash && <ResultCopyField label="Transaction hash" value={hash} copied={copied} onCopy={onCopy} />}
      <TechnicalDetails evidence={props.evidence} copied={copied} onCopy={onCopy} />
    </Card>;
  }

  const { bookingId, owner, slot, evidence, depositHeld = "unknown" } = props;
  const bookedEvent = evidence.events?.find((event) => event.name === "Booked");
  const eventDeposit = formatSusd(String(bookedEvent?.args.deposit ?? ""));
  const held = depositHeld !== "unknown" ? depositHeld :
    eventDeposit === "unknown" ? "unknown" : `${eventDeposit} sUSD`;
  const depositDescription = held === "unknown"
    ? "Your deposit is held until you cancel or the visit ends. The amount is unknown."
    : `Your ${held} deposit is held until you cancel or the visit ends.`;

  return <Card className="result-card">
    <Badge className="result-confirmed"><Check size={14} strokeWidth={3} aria-hidden="true" />
      {IS_MOCK ? "Mock chain · Confirmed" : "Confirmed"}</Badge>
    <h3>Booking confirmed</h3>
    <p className="result-intro">{depositDescription}</p>
    <dl className="result-highlights">
      <div><dt>Booking time</dt><dd>{formatTime(slot.start)}</dd></div>
      <div><dt>Deposit held</dt><dd>{held}</dd></div>
      <div><dt>Free cancellation until</dt><dd>{formatTime(slot.cancelBy)}</dd></div>
    </dl>
    <PaymentEvidence evidence={evidence} owner={owner} />
    <NetworkFee evidence={evidence} hash={hash} copied={copied} onCopy={onCopy} />
    <section className="result-block result-identifiers" aria-label="Booking identifiers">
      <ResultCopyField label="Booking ID" value={bookingId} copied={copied} onCopy={onCopy} />
      <ResultCopyField label="Transaction hash" value={hash} copied={copied} onCopy={onCopy} />
    </section>
    <TechnicalDetails evidence={evidence} copied={copied} onCopy={onCopy} />
    <div className="result-actions">
      <Button onClick={() => navigate(`booking/${bookingId}`)}>Manage booking</Button>
      <Button variant="secondary" onClick={() => navigate("")}>Book another time</Button>
    </div>
  </Card>;
}
