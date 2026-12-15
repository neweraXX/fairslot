import type { RefObject } from "react";
import { WalletCards } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./ui";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";

export function WalletDialog({
  open,
  onOpenChange,
  opener,
  accepted,
  room,
  wallets,
  onWallet,
  onDemo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  opener: RefObject<HTMLElement | null>;
  accepted: RefObject<boolean>;
  room: string;
  wallets: DiscoveredWallet[];
  onWallet: (wallet: DiscoveredWallet) => void;
  onDemo: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <button className="dialog-trigger-hidden" aria-hidden="true" tabIndex={-1}>
          Open
        </button>
      </DialogTrigger>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!accepted.current) opener.current?.focus();
        }}
      >
        <DialogTitle asChild><h2>Choose how to continue</h2></DialogTitle>
        <DialogDescription asChild>
          <p>Connect a wallet to reserve {room}.</p>
        </DialogDescription>
        <div className="choice-list">
          {wallets.map((wallet) => (
            <Button
              key={wallet.info.uuid}
              variant="secondary"
              className="choice"
              onClick={() => onWallet(wallet)}
            >
              <WalletCards size={20} />
              <span>Use {wallet.info.name}</span>
            </Button>
          ))}
          <Button variant="secondary" className="choice" onClick={onDemo}>
            <WalletCards size={20} />
            <span>Try instantly<small>Demo wallet on this page</small></span>
          </Button>
        </div>
        <p className="fine-print">
          Demo wallet keys are stored in this browser. Use only on testnet.
        </p>
      </DialogContent>
    </Dialog>
  );
}
