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
  emailAvailable = false,
  emailState = "idle",
  onEmailPrepare,
  connect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  opener: RefObject<HTMLElement | null>;
  accepted: RefObject<boolean>;
  room: string;
  wallets: DiscoveredWallet[];
  emailAvailable?: boolean;
  emailState?: "idle" | "loading" | "ready" | "origin" | "load-error";
  onEmailPrepare?: () => void;
  connect: (choice: WalletChoiceValue) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [emailConnecting, setEmailConnecting] = useState(false);
  return (
    <Dialog open={open} modal={!emailConnecting}
      onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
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
        {open && <WalletChoice wallets={wallets} emailAvailable={emailAvailable} emailState={emailState}
          onEmailPrepare={onEmailPrepare}
          onConnect={connect} onBack={() => onOpenChange(false)}
          onBusyChange={(next, choice) => {
            setBusy(next);
            setEmailConnecting(next && choice?.kind === "email");
          }} />}
      </DialogContent>
    </Dialog>
  );
}
