import { useEffect, useState } from "react";
import { Check, ExternalLink, Star } from "lucide-react";
import type { Hex } from "viem";
import { config } from "../config";
import { readRatedStars } from "../lib/flows/live/reads";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { formatPros, formatTime } from "../ui/format";
import { Badge, Button, Card, RadioGroup, RadioItem } from "./ui";
import { ResultCopyField } from "./ResultCopyField";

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
  return <RadioGroup aria-label="Rating" className="rating-stars" value={value ? String(value) : ""}
    onValueChange={(next) => onChange?.(Number(next))} disabled={disabled}>
    {[1, 2, 3, 4, 5].map((star) => <RadioItem key={star} value={String(star)}
      aria-label={`${star} ${star === 1 ? "star" : "stars"}`} className="rating-star"
      data-filled={star <= value}><Star size={28} fill={star <= value ? "currentColor" : "none"}
        aria-hidden="true" /></RadioItem>)}
  </RadioGroup>;
}

function RatingProgress({ flow, onCheck, copied, onCopy }: Pick<RatingPanelProps,
  "flow" | "onCheck" | "copied" | "onCopy">) {
  if (flow.step === "idle" || flow.step === "confirmed") return null;
  const failed = flow.step === "failed";
  const current = flow.hash || flow.step === "confirming" ? 2 : flow.step === "sending" ? 1 : 0;
  const labels = ["Sign rating", "Send transaction", "Confirm on-chain"];
  const messages: Record<string, string> = {
    WrongBookingOwner: "This booking belongs to another wallet.",
    BookingDataUnavailable: "Booking details are unavailable. Re-read from chain.",
    WrongState: "This booking cannot be rated in its current state.",
    TooEarly: "You can rate after the booking ends.",
    BadStars: "Choose a rating from 1 to 5 stars.",
  };
  const detail = flow.message?.split("RatingNotAllowed:")[1]?.split(/\s/)[0] ?? "";
  const message = !failed ? `${labels[current]}…` : flow.reason === "RatingNotAllowed"
    ? messages[detail] ?? "This booking cannot be rated."
    : flow.reason === "UserRejected" ? "You declined the signature."
      : flow.reason === "RelayBusy" ? flow.message?.includes("retry limit")
        ? "Setup service busy. Automatic retry limit reached." : "Setup service busy. Retrying shortly."
        : flow.reason === "AlreadyRated" ? "This booking was already rated. Re-read from chain."
          : flow.reason === "CommentTooLong" ? "Comment must be 280 characters or fewer."
            : flow.reason === "UNKNOWN" || flow.reason === "TIMEOUT" ? "Confirmation unknown."
              : flow.message ?? "Rating could not be completed.";
  return <div className="rating-progress" aria-label="Rating progress">
    <p role="status" className={failed ? "manage-progress-error" : "manage-progress-status"}>{message}</p>
    <ol className="manage-stepper">{labels.map((label, index) => <li key={label}
      className={index < current ? "is-done" : index === current && !failed ? "is-active" : ""}>
      <span className="step-mark" aria-hidden="true">{index < current ? "✓" : index + 1}</span>{label}</li>)}</ol>
    {flow.hash && <ResultCopyField label="Transaction hash" value={flow.hash}
      copied={copied} onCopy={onCopy} />}
    {failed && (flow.hash || flow.reason === "UNKNOWN" || flow.reason === "TIMEOUT") &&
      <Button variant="secondary" onClick={onCheck}>Check status</Button>}
  </div>;
}

function RatingReceipt({ flow, stars, copied, onCopy }: Pick<RatingPanelProps,
  "flow" | "stars" | "copied" | "onCopy">) {
  if (flow.step !== "confirmed" || !flow.hash) return null;
  const before = formatPros(flow.evidence?.ownerBalanceBefore);
  const after = formatPros(flow.evidence?.ownerBalanceAfter);
  return <div className="rating-receipt">
    <Badge className="result-confirmed"><Check size={15} aria-hidden="true" />Rated</Badge>
    <p className="rating-result-stars">{stars} of 5 stars</p>
    <p>Your PROS balance: {before} → {after}</p>
    <ResultCopyField label="Transaction hash" value={flow.hash} copied={copied} onCopy={onCopy} />
    <a className="result-explorer" href={`${config.explorerUrl}/tx/${flow.hash}`}
      target="_blank" rel="noopener noreferrer">View transaction on Pharosscan
      <ExternalLink size={15} aria-hidden="true" /></a>
  </div>;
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
  if (availability === "hidden") return null;
  const rated = availability === "rated" || props.flow.step === "confirmed";
  const busy = !["idle", "failed", "confirmed"].includes(props.flow.step);
  const retryLimit = props.flow.reason === "RelayBusy" && props.flow.message?.includes("retry limit");
  const count = Array.from(props.comment).length;
  return <Card className="rating-panel" aria-label="Rating">
    <p className="eyebrow">{props.state === "SHOP_CANCELLED"
      ? "Review after shop cancellation" : "Deposit-backed review"}</p>
    <h2>{rated ? "Your rating" : "Rate this booking"}</h2>
    {availability === "rated" && props.flow.step !== "confirmed" && <div className="rating-recorded">
      <Badge className="result-confirmed"><Check size={15} aria-hidden="true" />Rated</Badge>
      <p className="rating-result-stars">{props.ratedStars ??
        (onChainRating?.id === props.id ? onChainRating.stars : null) ?? "unknown"} of 5 stars</p>
      <p>Thanks, your rating is recorded on-chain</p></div>}
    {availability === "early" && <p>You can rate after {formatTime(Number(props.record!.end))}</p>}
    {availability === "ready" && !rated && <>
      <Stars value={props.stars} onChange={props.onStars} disabled={busy || !!props.flow.hash} />
      <label className="rating-comment" htmlFor="rating-comment">Comment <span>(optional)</span></label>
      <textarea id="rating-comment" value={props.comment} disabled={busy || !!props.flow.hash}
        onChange={(event) => props.onComment(Array.from(event.target.value).slice(0, 280).join(""))}
        aria-describedby="rating-privacy rating-count" maxLength={560} rows={3} />
      <div className="rating-comment-meta"><span id="rating-privacy">
        Your comment is hashed on-chain; the text is not stored.</span>
        <span id="rating-count">{count}/280</span></div>
      {props.flow.reason !== "UserRejected" && <Button onClick={props.onSubmit}
        disabled={!props.stars || busy || !!props.flow.hash ||
          (props.flow.reason === "RelayBusy" && !retryLimit)}>
        {retryLimit ? "Try again" : "Submit rating"}</Button>}
      {props.flow.step === "failed" && props.flow.reason === "UserRejected" &&
        <Button onClick={props.onSubmit}>Sign again</Button>}
    </>}
    <RatingProgress {...props} />
    <RatingReceipt {...props} />
  </Card>;
}
