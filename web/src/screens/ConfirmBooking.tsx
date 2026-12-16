import { Check, Copy, ShieldCheck, CalendarDays } from "lucide-react";
import type { Address } from "viem";
import { Badge, Button, Card } from "../components/ui";
import { SummaryRow } from "../components/SummaryRow";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";
import type { WalletConnection } from "../lib/wallet/types";
import { BookingResult } from "./BookingResult";
import { WalletChoice, type WalletChoiceValue } from "../components/WalletChoice";
import { formatTime, heldDeposit, type Slot } from "../ui/format";
import { config } from "../config";
import { navigate } from "../router";
import { IS_MOCK } from "../config";

export function ConfirmBooking({
  headingRef,
  slot,
  sessionKeyAddress,
  copied,
  onCopy,
  wallet,
  wallets,
  connect,
  flow,
  mock,
  onRun,
  onDisconnect,
  bookingRecord,
}: {
  headingRef: (node: HTMLHeadingElement | null) => void;
  slot: Slot;
  sessionKeyAddress: Address | null;
  copied: string;
  onCopy: (value: string) => void;
  wallet: WalletConnection | null;
  wallets: DiscoveredWallet[];
  connect: (choice: WalletChoiceValue) => Promise<void>;
  flow: FlowState;
  mock: boolean;
  onRun: () => void;
  onDisconnect: () => void;
  bookingRecord: BookingRecord | null;
}) {
  const labels = ["Get demo tokens", "Authorize deposit", "Confirm booking", "Sending", "Confirmed"];
  const index = flow.step === "idle"
    ? -1
    : ["claim", "permit", "bookIntent", "sending", "confirming", "confirmed"].indexOf(flow.step);
  const confirmed = flow.step === "confirmed";
  const bookingId = flow.bookingId ?? (`0x${"b".repeat(64)}` as `0x${string}`);
  return (
    <>
      <section className="shop-column">
        <button className="back-link" onClick={() => navigate("")}>Back to available times</button>
        <h1 ref={headingRef} tabIndex={-1}>Confirm your booking</h1>
        <p className="lead">Review the offer details before connecting your wallet.</p>
        <Card className="summary-card">
          <div className="summary-head">
            <div>
              <Badge>{slot.offer && slot.signature ? "Offer verified" : "Illustrative offer"}</Badge>
              <h2>Lumen Spa</h2>
            </div>
            <ShieldCheck size={22} />
          </div>
          <dl className="summary-list">
            <SummaryRow label="Service" value={slot.room} />
            <SummaryRow label="Date and time" value={formatTime(slot.start)} />
            <SummaryRow label="Deposit" value="5 sUSD" />
            <SummaryRow label="Free cancellation until" value={formatTime(slot.cancelBy)} />
            <SummaryRow label="Platform fee" value="3% of deposit after service" />
            <SummaryRow label="Book contract" value={config.book} mono />
            <SummaryRow label="Session key (K)" value={sessionKeyAddress ?? "Created when setup begins"} mono />
          </dl>
          <p className="fine-print">Your wallet will show an offerHash; it is the fingerprint of the details above.</p>
          <div className="mono-copy">
            <code>{slot.offerHash}</code>
            <Button variant="ghost" onClick={() => onCopy(slot.offerHash)} aria-label="Copy offer hash">
              <Copy size={16} />
              {copied === slot.offerHash ? "Copied" : "Copy"}
            </Button>
          </div>
        </Card>
        {!wallet ? (
          <Card>
            <h2>How do you want to confirm?</h2>
            <p className="muted">Connect a wallet to reserve {slot.room}. No FairSlot account is needed.</p>
            <WalletChoice wallets={wallets} onConnect={connect} onBack={() => navigate("")} />
          </Card>
        ) : (
          <Card>
            <h2>Booking progress</h2>
            <p className="muted">
              {IS_MOCK
                ? "Mock mode: in-memory chain and relay."
                : "Wallet connected. Review the verified offer and confirm below."}
            </p>
            <ol className="step-list">
              {labels.map((label, step) => (
                <li key={label} className={step < index ? "done" : step === index ? "current" : ""}>
                  <span className="step-mark">{step < index ? <Check size={14} /> : step + 1}</span>
                  {label}
                  {step === 0 && <small>Only if demo tokens are not available</small>}
                </li>
              ))}
            </ol>
            <div className="action-row">
              <Button disabled={flow.step === "confirmed" || flow.step === "confirming"} onClick={onRun}>
                {mock ? "Run booking" : "Confirm booking"}
              </Button>
              <Button variant="secondary" onClick={onDisconnect}>Disconnect</Button>
            </div>
          </Card>
        )}
        {confirmed && (
          <div className="result-mobile">
            <BookingResult
              bookingId={bookingId}
              owner={wallet?.address}
              slot={slot}
              onCopy={onCopy}
              copied={copied}
              mock={mock}
              evidence={flow.evidence}
              hash={flow.hash}
              depositHeld={heldDeposit(bookingRecord)}
            />
          </div>
        )}
      </section>
      <aside className="booking-column">
        <h2>Your booking</h2>
        {confirmed ? (
          <BookingResult
              bookingId={bookingId}
              owner={wallet?.address}
              slot={slot}
              onCopy={onCopy}
              copied={copied}
              mock={mock}
              evidence={flow.evidence}
              hash={flow.hash}
              depositHeld={heldDeposit(bookingRecord)}
            />
        ) : (
          <div className="empty-booking">
            <CalendarDays size={24} />
            <p>Your booking details will appear here.</p>
            <span>Select a time to get started.</span>
          </div>
        )}
      </aside>
    </>
  );
}
