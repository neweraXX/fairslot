import type { FlowState, BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { heldDeposit, type Slot } from "../ui/format";
import { BookingResult } from "./BookingResult";
import { ShopMain } from "./ShopMain";

interface ShopProps {
  headingRef: (node: HTMLHeadingElement | null) => void;
  slots: Slot[];
  loading: boolean;
  relayError: boolean;
  wakingAttempt?: number | null;
  headStale?: boolean;
  slotTaken?: boolean;
  slotTakenRoom?: string | null;
  onRefresh?: () => void | Promise<void>;
  onBegin: (slot: Slot) => void;
  confirmed: boolean;
  resultSlot: Slot;
  flow: FlowState;
  wallet: WalletConnection | null;
  bookingRecord: BookingRecord | null;
  copied: string;
  onCopy: (value: string) => void;
}

export function Shop(props: ShopProps) {
  return <div className="shop-screen">
    <ShopMain {...props} />
    {props.confirmed && <ShopAside {...props} />}
  </div>;
}

function ShopAside({ confirmed, flow, wallet, resultSlot, bookingRecord, onCopy, copied }: ShopProps) {
  return <aside className="booking-column">
    <h2>Your booking</h2>
    {confirmed && flow.bookingId ? <BookingResult
      bookingId={flow.bookingId}
      owner={wallet?.address}
      slot={resultSlot}
      onCopy={onCopy}
      copied={copied}
      evidence={flow.evidence}
      hash={flow.hash}
      depositHeld={heldDeposit(bookingRecord)}
    /> : null}
  </aside>;
}
