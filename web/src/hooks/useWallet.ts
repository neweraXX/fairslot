import { useEffect, useState } from "react";
import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { connectBrowserWallet } from "../lib/wallet/browser";
import { connectDemoWallet } from "../lib/wallet/demo";
import { discoverWallets, type DiscoveredWallet } from "../lib/wallet/eip6963";
import type { WalletConnection } from "../lib/wallet/types";
import { getSessionKey } from "../lib/sessionKey";
import type { FlowState } from "../lib/flows/types";

function connectionError(cause: unknown): Error {
  const error = cause as { code?: unknown; name?: string; message?: string } | null;
  const code = Number(error?.code);
  const name = code === 4001 ? "UserRejected" : code === 4902 ? "ChainNotAdded"
    : code === 4100 ? "Unauthorized" : error?.name ?? "UnknownWalletError";
  return Object.assign(new Error(error?.message ?? name), { name, code });
}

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
    let connection: WalletConnection;
    try {
      connection = await connectBrowserWallet(provider, () => {
        setFlow((state) => ({ ...state, step: "failed", reason: "AccountChanged" }));
      });
    } catch (error) {
      throw connectionError(error);
    }
    setWallet(connection);
    updateSessionAddress();
    onConnected();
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
