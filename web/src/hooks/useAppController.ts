import { useEffect, useRef, useState } from "react";
import { navigate } from "../router";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { exportDemoWalletKey } from "../lib/wallet/demo";
import { useRoute } from "./useRoute";
import { useOffers } from "./useOffers";
import { useWallet } from "./useWallet";
import { useLatestBlock } from "./useLatestBlock";
import { useBookingController } from "./useBookingController";
import { useCancelController } from "./useCancelController";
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
    navigate("reserve");
  });
  const chain = useLatestBlock(route, walletState.wallet);
  const booking = useBookingController(walletState.wallet, async (bookingId) => {
    const deps = createLiveFlowDependencies(() => walletState.wallet?.signer ?? null);
    const record = await deps.rpc.readBooking(bookingId);
    chain.setRecord(record);
    chain.setState(record.state === 1 ? "FUNDED" : "unknown");
  });
  useEffect(() => booking.setFlow({ step: "idle" }), [route]);
  useEffect(() => {
    if (booking.flow.step !== "failed" || booking.flow.reason !== "SlotTaken") return;
    setSlotTaken(true);
    setSlotTakenRoom(booking.selected?.room ?? null);
    booking.setSelected(null);
    void offers.refresh();
    navigate("");
  }, [booking.flow.step, booking.flow.reason]);
  const cancel = useCancelController(route, walletState.wallet, booking.setFlow, () => {
    chain.setState("CUSTOMER_CANCELLED");
  });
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
    setDialogOpen(true);
  };
  const connect = async (choice: WalletChoiceValue) => {
    if (choice.kind === "browser") return walletState.chooseWallet(choice.wallet, booking.setFlow);
    if (choice.kind === "demo") return walletState.chooseDemo();
    throw Object.assign(new Error("Email connection is unavailable"), { name: "EmailUnavailable" });
  };

  return {
    route,
    bindHeading,
    offers,
    walletState,
    chain,
    booking,
    cancel,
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
