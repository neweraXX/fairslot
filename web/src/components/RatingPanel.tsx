import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import type { Hex } from "viem";
import { readRatedStars } from "../lib/flows/live/reads";
import { pendingRateKey } from "../lib/flows/rate";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { formatTime } from "../ui/format";
import { isConfirmedOutcome, networkFeeCopy, outcomeStatus } from "../ui/bookingEvidence";
import { Button, Card, RadioGroup, RadioItem } from "./ui";
import { TxOutcome } from "./TxOutcome";

export interface RatingPanelProps {
  id: Hex; record: BookingRecord | null; state: string; timestamp: bigint | null;
  blockNumber?: bigint | null; wallet: WalletConnection | null; flow: FlowState;
  stars: number; comment: string; onStars: (value: number) => void;
  onComment: (value: string) => void; onSubmit: () => void; onCheck: () => void;
  copied: string; onCopy: (value: string) => void; ratedStars?: number | null;
}

export function ratingAvailability(props: Pick<RatingPanelProps,
  "record" | "state" | "timestamp" | "wallet">): "hidden" | "early" | "ready" | "rated" {
  const { record, state, timestamp, wallet } = props;
  if (!record) return "hidden";
  if (record.rated === true) return "rated";
  if (!wallet || record.owner.toLowerCase() !== wallet.address.toLowerCase()) return "hidden";
  if (record.rated !== false || record.end === undefined) return "hidden";
  if (state === "SHOP_CANCELLED") return "ready";
  if (state !== "FUNDED" && state !== "SETTLED") return "hidden";
  if (timestamp === null) return "hidden";
  return timestamp >= record.end ? "ready" : "early";
}

function Stars({ value, onChange, disabled = false }: {
  value: number; onChange?: (value: number) => void; disabled?: boolean;
}) {
  return <RadioGroup aria-label="Rating from 1 to 5 stars" className="rating-stars" value={value ? String(value) : ""}
    onValueChange={(next) => onChange?.(Number(next))} disabled={disabled}>
    {[1, 2, 3, 4, 5].map((star) => <RadioItem key={star} value={String(star)}
      aria-label={`${star} ${star === 1 ? "star" : "stars"}`} className="rating-star"
      data-filled={star <= value}><Star size={28} fill={star <= value ? "currentColor" : "none"}
        aria-hidden="true" /></RadioItem>)}
  </RadioGroup>;
}

const steps = ["Preparing your session", "Sign rating", "Checking before sending",
  "Sending", "Confirming on-chain"];

function stage(flow: FlowState): number {
  if (flow.hash || flow.step === "confirming") return 4;
  if (flow.step === "sending") return 3;
  if (flow.step === "preflight") return 2;
  if (flow.step === "bookIntent") return 1;
  return flow.step === "ensuringSessionKey" || flow.step === "verifyingOffer" ? 0 : -1;
}

function failureMessage(flow: FlowState, pending: boolean): string {
  if (flow.reason === "APPROVED_APP_REVERT") return "Rating transaction failed. You can try again.";
  if (pending) return "Confirmation unknown. Check status before trying again.";
  const detail = flow.message?.split("RatingNotAllowed:")[1]?.split(/\s/)[0] ?? "";
  const reasons: Record<string, string> = {
    WrongBookingOwner: "This booking belongs to another wallet.",
    BookingDataUnavailable: "Booking details are unavailable. Re-read from chain.",
    WrongState: "This booking cannot be rated in its current state.",
    TooEarly: "You can rate after the booking ends.",
    BadStars: "Choose a rating from 1 to 5 stars.",
  };
  if (flow.reason === "RatingNotAllowed") return reasons[detail] ?? "This booking cannot be rated.";
  if (flow.reason === "UserRejected") return "You declined the signature.";
  if (flow.reason === "AccountChanged") return "Wallet changed. Reconnect and try again.";
  if (flow.reason === "AlreadyRated") return "This booking was already rated. Re-read from chain.";
  if (flow.reason === "CommentTooLong") return "Comment must be 280 characters or fewer.";
  if (flow.reason === "RelayBusy") return flow.message?.includes("retry limit")
    ? "Setup service busy. Automatic retry limit reached."
    : "Setup service busy. Retrying shortly.";
  return "Rating could not be completed. Check the booking and try again.";
}

function pendingHash(props: RatingPanelProps): Hex | undefined {
  if (!props.record || typeof sessionStorage === "undefined") return undefined;
  try {
    const raw = sessionStorage.getItem(pendingRateKey(props.record.owner, props.id));
    const hash = raw && (JSON.parse(raw) as { hash?: string }).hash;
    return hash && /^0x[\da-f]{64}$/i.test(hash) ? hash as Hex : undefined;
  } catch { return undefined; }
}

function RatingProgress({ flow, pending }: { flow: FlowState; pending: boolean }) {
  if (flow.step === "confirmed") return null;
  const failed = flow.step === "failed";
  const current = stage(flow);
  if (current < 0 && !failed && !pending) return null;
  const message = failed ? failureMessage(flow, pending)
    : pending && current < 0 ? "Confirming on-chain…" : `${steps[current]}…`;
  return <div className="rating-progress" aria-label="Rating progress">
    <p role="status" aria-live="polite" className={failed ? "manage-progress-error" : "manage-progress-status"}>
      {message}</p>
    <ol className="manage-stepper">{steps.map((label, index) => <li key={label}
      className={index < current ? "is-done" : index === current && !failed ? "is-active" : ""}
      aria-current={index === current && !failed ? "step" : undefined}>
      <span className="step-mark" aria-hidden="true">{index < current ? "✓" : index + 1}</span>
      {label}<span className="sr-only">{index < current ? ", done" : index === current && !failed
        ? ", in progress" : ""}</span></li>)}</ol>
  </div>;
}

function RatingResult({ props, hash, canCheck }: {
  props: RatingPanelProps; hash: Hex; canCheck: boolean;
}) {
  const { flow, record, id } = props;
  const expected = { kind: "rate" as const, hash, bookingId: id, owner: record?.owner };
  const verified = !!record && flow.step === "confirmed" && isConfirmedOutcome(flow.evidence, expected);
  const event = verified ? flow.evidence?.events?.find((item) => item.name === "Rated" &&
    String(item.args.bookingId).toLowerCase() === id.toLowerCase() &&
    String(item.args.owner).toLowerCase() === record.owner.toLowerCase()) : undefined;
  const eventStars = Number(event?.args.stars);
  const confirmed = verified && Number.isInteger(eventStars) && eventStars >= 1 && eventStars <= 5;
  const statusStep = flow.step === "idle" && canCheck ? "confirming" : flow.step;
  const status = flow.reason === "APPROVED_APP_REVERT" ? "failed"
    : confirmed ? "confirmed" : outcomeStatus(flow.evidence, expected, statusStep, false);
  const title = status === "confirmed" ? `Your rating: ${eventStars} of 5 stars`
    : status === "failed" ? "Rating transaction failed"
      : status === "pending" ? "Rating sent, awaiting confirmation"
        : status === "checking" ? "Checking rating result" : "Rating confirmation unknown";
  return <TxOutcome kind="rate" status={status} title={title} txHash={hash} bookingId={id}
    blockNumber={flow.evidence?.blockNumber} blockTime={flow.evidence?.blockTimestamp}
    copied={props.copied} onCopy={props.onCopy} {...networkFeeCopy(flow.evidence, record?.owner)}
    summary={<p>{confirmed ? "Your rating was recorded on-chain."
      : status === "failed" ? "You can try rating again."
        : "A matching receipt and rating event are needed to confirm your rating."}</p>}
    actions={canCheck && (status === "unknown" || status === "checking")
      ? <Button variant="secondary" onClick={props.onCheck}>Check status</Button> : undefined} />;
}

export function RatingPanel(props: RatingPanelProps) {
  const [onChainRating, setOnChainRating] = useState<{ id: Hex; stars: number | null } | null>(null);
  const availability = ratingAvailability(props);
  useEffect(() => {
    if (availability !== "rated" || !props.blockNumber || props.ratedStars !== undefined) return;
    let active = true;
    void readRatedStars(props.id, props.blockNumber)
      .then((stars) => { if (active) setOnChainRating({ id: props.id, stars }); })
      .catch(() => { if (active) setOnChainRating({ id: props.id, stars: null }); });
    return () => { active = false; };
  }, [availability, props.id, props.blockNumber, props.ratedStars]);
  const savedHash = pendingHash(props);
  const hash = props.flow.hash ?? savedHash;
  const pending = !!savedHash || (!!props.flow.hash && props.flow.reason !== "APPROVED_APP_REVERT" &&
    props.flow.step !== "confirmed");
  const busy = !["idle", "failed", "confirmed"].includes(props.flow.step);
  const locked = busy || pending;
  const confirmed = props.flow.step === "confirmed" && !!props.flow.hash && !!props.record &&
    isConfirmedOutcome(props.flow.evidence, { kind: "rate", hash: props.flow.hash,
      bookingId: props.id, owner: props.record.owner });
  const rated = availability === "rated" || confirmed;
  const retryLimit = props.flow.reason === "RelayBusy" && props.flow.message?.includes("retry limit");
  const count = Array.from(props.comment).length;
  if (availability === "hidden" && !hash) return null;
  const readStars = props.ratedStars ?? (onChainRating?.id === props.id ? onChainRating.stars : null);
  const recordedStars = readStars && Number.isInteger(readStars) && readStars >= 1 && readStars <= 5
    ? readStars : null;
  return <Card className="rating-panel" aria-label="Rating">
    <p className="eyebrow">{props.state === "SHOP_CANCELLED"
      ? "Review after shop cancellation" : "Deposit-backed review"}</p>
    <h2>{rated ? "Your rating" : "Rate this booking"}</h2>
    {availability === "rated" && !confirmed && <div className="rating-recorded">
      <p className="rating-result-stars">{recordedStars == null
        ? "You rated this booking" : `${recordedStars} of 5 stars`}</p>
      <p>Your rating is recorded on-chain.</p></div>}
    {availability === "early" && <p>You can rate after {formatTime(Number(props.record!.end))}</p>}
    {availability === "ready" && !rated && <>
      <Stars value={props.stars} onChange={props.onStars} disabled={locked} />
      <label className="rating-comment" htmlFor="rating-comment">Comment <span>(optional)</span></label>
      <textarea id="rating-comment" value={props.comment} disabled={locked}
        onChange={(event) => props.onComment(Array.from(event.target.value).slice(0, 280).join(""))}
        aria-describedby="rating-privacy rating-count" maxLength={560} rows={3} />
      <div className="rating-comment-meta"><span id="rating-privacy">
        Your comment is hashed on-chain; the text is not stored.</span>
        <span id="rating-count">{count}/280</span></div>
      <Button onClick={props.onSubmit} disabled={!props.stars || locked ||
        (props.flow.reason === "RelayBusy" && !retryLimit)}>
        {props.flow.reason === "UserRejected" ? "Sign again" : retryLimit ? "Try again" : "Submit rating"}
      </Button>
      {pending && <p className="rating-pending-note">Waiting for your earlier rating to confirm.</p>}
    </>}
    <RatingProgress flow={props.flow} pending={pending} />
    {hash && <RatingResult props={props} hash={hash} canCheck={!!savedHash} />}
  </Card>;
}
