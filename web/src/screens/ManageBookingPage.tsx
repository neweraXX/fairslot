import { CancelEvidence } from "../components/CancelEvidence";
import { CancelProgress } from "../components/CancelProgress";
import { RatingPanel, type RatingPanelProps } from "../components/RatingPanel";
import { ManageBooking, type ManageBookingProps } from "./ManageBooking";
import type { FlowState } from "../lib/flows/types";
import { navigate } from "../router";

export interface ManageBookingPageProps extends ManageBookingProps {
  headingRef: (node: HTMLHeadingElement | null) => void;
  flow: FlowState;
  onCheck: () => void;
  requestedAt?: number | null;
  bookedAt?: bigint | null;
  rating?: Pick<RatingPanelProps, "flow" | "stars" | "comment" | "onStars" | "onComment" |
    "onSubmit" | "onCheck" | "ratedStars">;
}

export function ManageBookingPage(props: ManageBookingPageProps) {
  const { flow, copied, onCopy } = props;
  const refunded = flow.step === "confirmed" && !!flow.hash && !!flow.evidence &&
    flow.evidence.events?.some((event) => event.name === "CustomerCancelled");
  return <section className="full-column manage-page">
    <button className="back-link" onClick={() => navigate("")}>Back to shop</button>
    <p className="eyebrow">YOUR RESERVATION</p>
    <h1 ref={props.headingRef} tabIndex={-1}>Manage your booking</h1>
    <p className="lead">Review your booking and its latest on-chain status.</p>
    <ManageBooking {...props} />
    {!refunded && <CancelProgress flow={flow} copied={copied} onCopy={onCopy}
      onRetry={props.onCancelled} onCheck={props.onCheck} />}
    {refunded && flow.hash && flow.evidence && <CancelEvidence hash={flow.hash}
      evidence={flow.evidence} copied={copied} onCopy={onCopy}
      bookingId={props.id as `0x${string}`}
      bookedAt={props.bookedAt} requestedAt={props.requestedAt} />}
    {props.rating && <RatingPanel {...props.rating} id={props.id as `0x${string}`}
      record={props.record} state={props.state} timestamp={props.latestTimestamp}
      blockNumber={props.blockNumber} wallet={props.wallet} copied={copied} onCopy={onCopy} />}
  </section>;
}
