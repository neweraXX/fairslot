import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { Button, Card } from "../components/ui";
import { WalletChoice, type WalletChoiceValue } from "../components/WalletChoice";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";
import type { WalletConnection } from "../lib/wallet/types";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import { useOfferChecks } from "../hooks/useOfferChecks";
import type { verifyRelayOffer } from "../lib/verifyOffer";
import { heldDeposit, type Slot } from "../ui/format";
import { navigate } from "../router";
import { BookingResult } from "./BookingResult";
import { BookingProgress } from "./BookingProgress";
import { BookingFailure } from "./BookingFailure";
import { ConfirmOfferSummary } from "./ConfirmOfferSummary";
import { OfferCheckCard } from "./OfferCheckCard";
import { hasMatchingBookingResult } from "../components/StatusRegion";

export interface ConfirmBookingProps {
  headingRef: (node: HTMLHeadingElement | null) => void;
  slot: Slot; sessionKeyAddress: Address | null; copied: string;
  onCopy: (value: string) => void; wallet: WalletConnection | null;
  wallets: DiscoveredWallet[]; connect: (choice: WalletChoiceValue) => Promise<void>;
  emailAvailable?: boolean; onEmailPrepare?: () => void;
  emailState?: "idle" | "loading" | "ready" | "origin" | "load-error";
  flow: FlowState; onRun: () => void; onCheck: () => void;
  onDisconnect: () => void; onStartAgain: () => void; bookingRecord: BookingRecord | null;
  checkOffer?: typeof verifyRelayOffer;
}

function ConfirmAction({ flow, ready, wallet, onRun }: {
  flow: FlowState; ready: boolean; wallet: WalletConnection | null; onRun: () => void;
}) {
  return <div className="confirm-action">
    <Button disabled={!ready || !wallet || flow.step !== "idle"} onClick={onRun}>
      Confirm booking
    </Button>
    {!wallet && <small>Connect a wallet to continue</small>}
    {wallet && !ready && <small>Offer checks must pass first</small>}
  </div>;
}

export function ConfirmBooking(props: ConfirmBookingProps) {
  const { slot, flow, wallet } = props;
  const broadcast = !!flow.hash || flow.step === "confirmed";
  const verifiedChecks = useOfferChecks(slot, broadcast, props.checkOffer);
  const checks = verifiedChecks.map((check) => {
    if (broadcast) return check;
    if (flow.reason === "SlotTaken" && check.label === "Slot is still open") {
      return { ...check, status: "failed" as const, detail: "This slot was just taken" };
    }
    if (flow.reason === "OfferExpired" && check.label === "Offer has not expired") {
      return { ...check, status: "failed" as const, detail: "This offer expired" };
    }
    return check;
  });
  const ready = checks.every((check) => check.status === "passed");
  const [countdown, setCountdown] = useState<number | null>(null);
  const retries = useRef(0);
  const lastStage = useRef<FlowState["step"]>("idle");
  const resultRef = useRef<HTMLDivElement>(null);
  if (flow.step !== "failed") lastStage.current = flow.step;
  useEffect(() => {
    if (flow.step !== "failed" || flow.reason !== "RelayBusy" || retries.current >= 3) return;
    const retryAfter = Number(flow.message?.match(/retry.after[:=\s]+(\d+)/i)?.[1] ?? 5);
    const seconds = Math.min(Math.max(retryAfter, 1), 30);
    setCountdown(seconds);
    const interval = window.setInterval(() => setCountdown((value) => Math.max((value ?? 1) - 1, 0)), 1000);
    const timer = window.setTimeout(() => { retries.current += 1; props.onRun(); }, seconds * 1000);
    return () => { clearInterval(interval); clearTimeout(timer); setCountdown(null); };
  }, [flow, props.onRun]);
  const pickAnother = () => navigate("");
  const result = flow.step === "confirmed" && flow.bookingId ? <BookingResult
    bookingId={flow.bookingId} owner={wallet?.address} slot={slot}
    onCopy={props.onCopy} copied={props.copied}
    evidence={flow.evidence} hash={flow.hash} depositHeld={heldDeposit(props.bookingRecord)} /> : null;
  const resultVerified = hasMatchingBookingResult(flow, wallet?.address, slot);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [flow.step, flow.bookingId]);
  const left = <div className="confirm-left">
      {broadcast ? <Card className="confirm-check-card confirm-check-history">
        <h2>Checked before sending</h2>
        <p className="muted">These checks were completed before the transaction was sent.</p>
      </Card> : <OfferCheckCard checks={checks} onPick={pickAnother}
        showAction={flow.reason !== "OfferExpired" && flow.reason !== "SlotTaken"} />}
      <ConfirmOfferSummary slot={slot} checks={checks} sessionKeyAddress={props.sessionKeyAddress}
        copied={props.copied} onCopy={props.onCopy} walletKind={wallet?.kind}
        sent={broadcast} showOfferHash={flow.step === "idle"} />
    </div>;
  const side = <div className="confirm-side">
      <Card className={result ? "confirm-progress-card" : "confirm-progress-card is-sticky"}>
        {flow.step === "idle" && <ConfirmAction flow={flow} ready={ready}
          wallet={wallet} onRun={props.onRun} />}
        {flow.step === "failed" && <BookingFailure flow={flow} countdown={countdown}
          onRetry={props.onRun} onCheck={props.onCheck} onPick={pickAnother}
          onStart={props.onStartAgain} />}
        <BookingProgress flow={flow} checks={checks} failedAt={lastStage.current}
          resultVerified={resultVerified} />
        {wallet && !broadcast && <Button variant="ghost" onClick={props.onDisconnect}>Disconnect</Button>}
      </Card>
      {!wallet && !broadcast && <Card><h2>Choose a wallet</h2>
        <WalletChoice wallets={props.wallets} emailAvailable={props.emailAvailable}
          emailState={props.emailState}
          onEmailPrepare={props.onEmailPrepare} onConnect={props.connect} onBack={pickAnother}
          continueVariant="secondary" showBack={false} />
      </Card>}
    </div>;
  const details = <div className="confirm-grid">{flow.step !== "idle"
    ? <>{side}{left}</> : <>{left}{side}</>}</div>;
  return <div className="confirm-page">
    {!broadcast && <button className="back-link" onClick={pickAnother}>Back to available times</button>}
    <h1 ref={props.headingRef} tabIndex={-1}>{result && resultVerified
      ? "Booking confirmed" : result || flow.step === "failed" && flow.hash ? "Confirmation unknown"
        : flow.hash ? "Confirming your booking"
        : flow.step === "failed" ? "Booking not sent" : "Confirm your booking"}</h1>
    {result ? <><div ref={resultRef} tabIndex={-1} className="confirm-result" aria-label="Booking result">
      {result}</div><details className="confirm-history"><summary>How it was confirmed</summary>
      {details}</details></> : <><p className="lead">{flow.step === "idle"
      ? "Review the verified offer before booking." : flow.step === "failed"
        ? "Choose a next step below." : flow.hash
          ? "The transaction was sent. Follow its status below." : "Follow your booking progress below."}</p>
      {details}</>}
  </div>;
}
