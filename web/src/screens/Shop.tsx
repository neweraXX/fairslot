import { CalendarDays } from "lucide-react";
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
  return <>
    <ShopMain {...props} />
    <ShopAside {...props} />
  </>;
}

function ShopAside({ confirmed, flow, wallet, resultSlot, bookingRecord, onCopy, copied }: ShopProps) {
  const bookingId = flow.bookingId ?? (`0x${"b".repeat(64)}` as `0x${string}`);
  return <aside className="booking-column">
    <h2>Your booking</h2>
    {confirmed ? <BookingResult
      bookingId={bookingId}
      owner={wallet?.address}
      slot={resultSlot}
      onCopy={onCopy}
      copied={copied}
      mock
      depositHeld={heldDeposit(bookingRecord)}
    /> : <div className="empty-booking">
      <CalendarDays size={24} />
      <p>Your booking details will appear here.</p>
      <span>Your details stay here as you reserve.</span>
    </div>}
  </aside>;
}
