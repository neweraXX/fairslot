import { WalletCards } from "lucide-react";
import { Button, Card } from "../components/ui";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";

export function ChooseWallet({
  wallets,
  onWallet,
  onDemo,
}: {
  wallets: DiscoveredWallet[];
  onWallet: (wallet: DiscoveredWallet) => void;
  onDemo: () => void;
}) {
  return (
    <Card>
      <h2>Choose a confirmation method</h2>
      <p className="muted">
        Choose one option to continue. No FairSlot account is required.
      </p>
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
      <Button className="choice" variant="secondary" onClick={onDemo}>
        <WalletCards size={20} />
        <span>
          Try instantly <small>Demo wallet on this page</small>
        </span>
      </Button>
      <p className="warning-copy">
        Demo wallet keys are stored in this browser and are not for real funds.
      </p>
    </Card>
  );
}
