import { useRef, useState } from "react";
import { navigate } from "../router";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { exportDemoWalletKey } from "../lib/wallet/demo";
import { useRoute } from "./useRoute";
import { useOffers } from "./useOffers";
import { useWallet } from "./useWallet";
import { useLatestBlock } from "./useLatestBlock";
import { useBookingController } from "./useBookingController";
import { useCancelController } from "./useCancelController";
import { clearCompletedBookings } from "../lib/flows/booking";
import { useRateController } from "./useRateController";
import { sampleSlots } from "../ui/sampleSlots";
import type { Slot } from "../ui/format";
import type { WalletChoiceValue } from "../components/WalletChoice";

export const isMockBuild = import.meta.env.DEV && import.meta.env.VITE_MOCK === "1";

export function useAppController() {
  const { route, bindHeading } = useRoute();
  const offers = useOffers();
  const [exportedKey, setExportedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [slotTaken, setSlotTaken] = useState(false);
  const [slotTakenRoom, setSlotTakenRoom] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const accepted = useRef(false);
  const walletState = useWallet(() => {
    accepted.current = true;
    setDialogOpen(false);
    if (route.name !== "booking") navigate("reserve");
  });
  const chain = useLatestBlock(route, walletState.wallet);
  const booking = useBookingController(walletState.wallet, async (bookingId) => {
    const deps = createLiveFlowDependencies(() => walletState.wallet?.signer ?? null);
    const record = await deps.rpc.readBooking(bookingId);
    chain.setRecord(record);
    chain.setState(record.state === 1 ? "FUNDED" : "unknown");
  });
  const cancel = useCancelController(route, walletState.wallet, chain.record, booking.setFlow, () => {
    if (walletState.wallet) clearCompletedBookings(walletState.wallet.address);
    chain.setState("CUSTOMER_CANCELLED");
    chain.refresh();
  });
  const rate = useRateController(route, walletState.wallet, chain.record, chain.refresh);
  const copy = async (value: string) => {
    await navigator.clipboard?.writeText(value);
    setCopied(value);
    setTimeout(() => setCopied(""), 2000);
  };
  const begin = (slot: Slot) => {
    setSlotTaken(false);
    setSlotTakenRoom(null);
    opener.current = document.activeElement as HTMLElement | null;
    accepted.current = false;
    booking.setSelected(slot);
    booking.setFlow({ step: "idle" });
    setDialogOpen(true);
    walletState.prepareEmail();
  };
  const connect = async (choice: WalletChoiceValue) => {
    if (choice.kind === "browser") return walletState.chooseWallet(choice.wallet, booking.setFlow);
    if (choice.kind === "demo") return walletState.chooseDemo();
    return walletState.chooseEmail();
  };

  return {
    route,
    bindHeading,
    offers,
    walletState,
    chain,
    booking,
    cancel,
    rate,
    copy,
    begin,
    connect,
    dialog: {
      open: dialogOpen,
      setOpen: setDialogOpen,
      opener,
      accepted,
    },
    copied,
    exportedKey,
    setExportedKey,
    exportDemoWalletKey,
    stateName: route.name === "states" ? (route.state ?? "4001") : "",
    currentSlot: booking.selected ?? sampleSlots[0]!,
    confirmed: booking.flow.step === "confirmed",
    slotTaken,
    slotTakenRoom,
  };
}
