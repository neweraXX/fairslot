import { useEffect, useRef, useState } from "react";
import { Check, CircleHelp, Clock3, LockKeyhole } from "lucide-react";
import { isHeadStale } from "@sdk/offer-check";
import { Badge, Button, Card, Dialog, DialogClose, DialogContent,
  DialogDescription, DialogTitle } from "../components/ui";
import { ResultCopyField } from "../components/ResultCopyField";
import { WalletChoice, type WalletChoiceValue } from "../components/WalletChoice";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { formatSusd, formatTime } from "../ui/format";
import { bookingReadAt } from "../hooks/useLatestBlock";

export interface ManageBookingProps {
  state: string; record: BookingRecord | null; latestTimestamp: bigint | null;
  blockNumber?: bigint | null; wallet: WalletConnection | null; id: string;
  onCopy: (value: string) => void; copied: string; onCancelled: () => void;
  onRefresh?: () => void; wallets?: DiscoveredWallet[];
  emailAvailable?: boolean; onEmailPrepare?: () => void;
  emailState?: "idle" | "loading" | "ready" | "origin" | "load-error";
  connect?: (choice: WalletChoiceValue) => Promise<void>; flow?: FlowState;
  onResultFocus?: () => void;
}

export function cancelAvailability(props: ManageBookingProps): string | null {
  const { record, state, wallet, latestTimestamp, flow } = props;
  if (!record) return "Booking details are unavailable. Re-read from chain.";
  if (state === "CUSTOMER_CANCELLED" || state === "SHOP_CANCELLED") return "This booking was cancelled.";
  if (state === "SETTLED") return "This booking has settled.";
  if (state !== "FUNDED") return "Booking status is unknown. Re-read from chain.";
  if (!wallet || record.owner.toLowerCase() !== wallet.address.toLowerCase()) return "Connect the booking wallet.";
  if (latestTimestamp === null) return "Latest block is unavailable. Refresh.";
  if (flow?.hash && flow.step !== "confirmed" && flow.receiptStatus !== "reverted")
    return "Check the cancellation transaction before trying again.";
  if (flow && !["idle", "failed", "confirmed"].includes(flow.step)) return "Cancellation is in progress.";
  if (latestTimestamp >= record.cancelBy) return "Free cancellation deadline passed.";
  if (isHeadStale({ timestamp: latestTimestamp }, Date.now()))
    return "The latest block is old. Read again before cancelling.";
  return null;
}

function StateBadge({ state }: { state: string }) {
  const icon = state === "FUNDED" ? <LockKeyhole size={15} />
    : state === "CUSTOMER_CANCELLED" || state === "SHOP_CANCELLED" ? <Check size={15} />
      : state === "SETTLED" ? <Clock3 size={15} /> : <CircleHelp size={15} />;
  const label = state === "CUSTOMER_CANCELLED" ? "Refunded"
    : state === "SHOP_CANCELLED" ? "Shop cancelled" : state === "SETTLED" ? "Settled"
      : state === "FUNDED" ? "Funded" : "Status unknown";
  return <Badge className={`manage-state manage-state-${state.toLowerCase()}`}>
    {icon}<span>{label}</span></Badge>;
}

function CancelDialog({ amount, owner, open, setOpen, onConfirm, returnFocus }: {
  amount: string; owner: string; open: boolean; setOpen: (value: boolean) => void;
  onConfirm: () => void; returnFocus: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus(); }}
    onOpenAutoFocus={(event) => {
      event.preventDefault(); keepRef.current?.focus();
    }}>
      <DialogTitle>Cancel this booking?</DialogTitle>
      <DialogDescription>If cancellation is confirmed, {amount} will return to <code>{owner}</code>.</DialogDescription>
      <div className="manage-dialog-actions">
        <DialogClose asChild>
          <Button ref={keepRef} variant="secondary">Keep booking</Button>
        </DialogClose>
        <Button variant="danger" onClick={onConfirm}>Confirm cancel</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function BookingReadout({ props, amount, stale }: {
  props: ManageBookingProps; amount: string; stale: boolean;
}) {
  const { state, record, id, copied, onCopy } = props;
  const readAt = bookingReadAt(record);
  return <>
    <div className="manage-top"><StateBadge state={state} />
      <span className="manage-chain-note">{state === "loading" ? "Reading booking"
        : state === "error" ? "Booking read failed" : record ? "Booking state read from chain"
          : "Booking state not read"}</span></div>
    <dl className="result-highlights">
      <div><dt>Booking time</dt><dd>Not read</dd></div>
      <div><dt>Deposit</dt><dd>{amount}</dd></div>
      <div><dt>Free cancellation until</dt>
        <dd>{record ? formatTime(Number(record.cancelBy)) : "unknown"}</dd></div>
    </dl>
    <section className="result-block result-identifiers">
      <ResultCopyField label="Booking ID" value={id} copied={copied} onCopy={onCopy} />
      <ResultCopyField label="Refund to" value={record?.owner} copied={copied} onCopy={onCopy} />
    </section>
    <div className="manage-sync"><Button variant="secondary" onClick={props.onRefresh}>Re-read from chain</Button>
      <span role="status">{state === "loading" ? "Reading booking from chain…"
        : state === "error" ? "Could not read booking. Try again."
          : state === "NONE" ? `No booking found at block ${props.blockNumber ?? "unknown"}`
          : props.blockNumber == null || !record ? "Booking read block unknown"
            : readAt === undefined ? `Booking read at block ${props.blockNumber}; time not read`
              : `Last read at block ${props.blockNumber}, ${new Intl.DateTimeFormat("en", {
                hour: "numeric", minute: "2-digit",
              }).format(readAt)}`}</span></div>
    {stale && <div className="manage-stale" role="status">The latest block is old. Read again before cancelling.
      <Button variant="secondary" onClick={props.onRefresh}>Refresh</Button></div>}
  </>;
}

export function ManageBooking(props: ManageBookingProps) {
  const { record, latestTimestamp, wallet, flow } = props;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const startingRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (flow && flow.step !== "idle") {
      setStarting(false);
      setDialogOpen(false);
    }
  }, [flow?.step]);
  const confirm = () => {
    if (starting || (flow && !["idle", "failed"].includes(flow.step))) return;
    setStarting(true);
    setDialogOpen(false);
    props.onCancelled();
    requestAnimationFrame(() => startingRef.current?.focus());
  };
  const ownerMatches = !!record && !!wallet && record.owner.toLowerCase() === wallet.address.toLowerCase();
  const stale = latestTimestamp !== null && isHeadStale({ timestamp: latestTimestamp }, Date.now());
  const reason = cancelAvailability(props);
  const amount = record ? `${formatSusd(record.amount)} sUSD` : "unknown";
  const near = !!record && latestTimestamp !== null && latestTimestamp < record.cancelBy &&
    record.cancelBy - latestTimestamp < 120n;
  const busy = starting || !!flow && !["idle", "failed", "confirmed"].includes(flow.step);
  return <Card className="result-card manage-card">
    <BookingReadout props={props} amount={amount} stale={stale} />
    {!wallet && record && <section className="manage-wallet"><h3>
      Connect the wallet that made this booking to manage it</h3>
      {props.connect && <WalletChoice wallets={props.wallets ?? []}
        emailAvailable={props.emailAvailable} onEmailPrepare={props.onEmailPrepare}
        emailState={props.emailState}
        onConnect={props.connect}
        onBack={() => undefined} continueVariant="secondary" showBack={false} />}</section>}
    {wallet && record && !ownerMatches && <p className="manage-notice">
      This booking belongs to another wallet.</p>}
    {ownerMatches && <div className="manage-action">
      <Button ref={cancelRef} variant="danger" disabled={!!reason || busy} onClick={() => setDialogOpen(true)}>
        Cancel &amp; refund {amount}</Button>
      {reason && <p className="manage-reason">{reason}</p>}
      {!reason && near && <p className="warning-copy">Cancellation may not confirm in time.</p>}
    </div>}
    {starting && <p ref={startingRef} tabIndex={-1} role="status" className="manage-starting">
      Starting cancellation… You cannot send it again while this is in progress.</p>}
    <CancelDialog amount={amount} owner={record?.owner ?? "unknown"} open={dialogOpen}
      setOpen={setDialogOpen} returnFocus={() => {
        if (starting) startingRef.current?.focus();
        else cancelRef.current?.focus();
      }} onConfirm={confirm} />
  </Card>;
}
