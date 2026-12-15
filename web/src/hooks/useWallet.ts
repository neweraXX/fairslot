import { useEffect, useState } from "react";
import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { connectBrowserWallet } from "../lib/wallet/browser";
import { connectDemoWallet } from "../lib/wallet/demo";
import { discoverWallets, type DiscoveredWallet } from "../lib/wallet/eip6963";
import type { WalletConnection } from "../lib/wallet/types";
import { getSessionKey } from "../lib/sessionKey";
import type { FlowState } from "../lib/flows/types";

export function useWallet(onConnected: () => void) {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [wallet, setWallet] = useState<WalletConnection | null>(null);
  const [sessionKeyAddress, setSessionKeyAddress] = useState<Address | null>(null);

  useEffect(() => {
    void discoverWallets().then(setWallets);
  }, []);

  const updateSessionAddress = () => {
    const key = getSessionKey();
    setSessionKeyAddress(key ? privateKeyToAccount(key).address : null);
  };

  const chooseDemo = () => {
    setWallet(connectDemoWallet());
    updateSessionAddress();
    onConnected();
  };

  const chooseWallet = async (
    provider: DiscoveredWallet,
    setFlow: (next: FlowState | ((current: FlowState) => FlowState)) => void,
  ) => {
    try {
      const connection = await connectBrowserWallet(provider, () => {
        setFlow((state) => ({ ...state, step: "failed", reason: "AccountChanged" }));
      });
      setWallet(connection);
      updateSessionAddress();
      onConnected();
    } catch (error) {
      setFlow({
        step: "failed",
        reason: Number((error as { code?: number })?.code) === 4001
          ? "UserRejected"
          : "UNKNOWN",
      });
    }
  };

  return {
    wallets,
    wallet,
    setWallet,
    sessionKeyAddress,
    chooseDemo,
    chooseWallet,
  };
}
