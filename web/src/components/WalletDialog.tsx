import { useState, type RefObject } from "react";
import { X } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui";
import { WalletChoice, type WalletChoiceValue } from "./WalletChoice";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";

export function WalletDialog({
  open,
  onOpenChange,
  opener,
  accepted,
  room,
  wallets,
  connect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  opener: RefObject<HTMLElement | null>;
  accepted: RefObject<boolean>;
  room: string;
  wallets: DiscoveredWallet[];
  connect: (choice: WalletChoiceValue) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!accepted.current) opener.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <Button className="wallet-close" variant="ghost" aria-label="Close" disabled={busy}
          onClick={() => onOpenChange(false)}>
          <X size={20} />
        </Button>
        <DialogTitle>How do you want to confirm?</DialogTitle>
        <DialogDescription>Connect a wallet to reserve {room}. No FairSlot account is needed.</DialogDescription>
        <WalletChoice wallets={wallets} onConnect={connect} onBack={() => onOpenChange(false)}
          onBusyChange={setBusy} />
      </DialogContent>
    </Dialog>
  );
}
