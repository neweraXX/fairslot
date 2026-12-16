import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { connectBrowserWallet } from "../lib/wallet/browser";
import { connectDemoWallet } from "../lib/wallet/demo";
import { isOriginError, isPrivyNetworkError, loadPrivy, type PrivyBridge } from "../lib/wallet/privy";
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
  const [privyModule, setPrivyModule] = useState<Awaited<ReturnType<typeof loadPrivy>> | null>(null);
  const [privyBridge, setPrivyBridge] = useState<PrivyBridge | null>(null);
  const [emailState, setEmailState] = useState<"idle" | "loading" | "ready" | "origin" | "load-error">("idle");
  const emailDisabled = useRef(false);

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

  const handlePrivyError = useCallback((cause: unknown) => {
    emailDisabled.current = true;
    setPrivyBridge(null);
    setEmailState(isOriginError(cause) ? "origin" : "load-error");
  }, []);
  const onPrivyReady = useCallback((bridge: PrivyBridge | null) => {
    if (emailDisabled.current) return;
    setPrivyBridge(bridge);
    if (bridge) setEmailState("ready");
  }, []);
  const prepareEmail = useCallback(() => {
    if (emailDisabled.current) return;
    setEmailState((current) => current === "idle" ? "loading" : current);
    void loadPrivy().then(setPrivyModule, handlePrivyError);
  }, [handlePrivyError]);
  const chooseEmail = async () => {
    if (!privyBridge) throw new Error("Email connection is unavailable");
    try {
      const connection = await privyBridge.login();
      setWallet(connection);
      updateSessionAddress();
      onConnected();
    } catch (cause) {
      if (isOriginError(cause) || isPrivyNetworkError(cause)) handlePrivyError(cause);
      throw cause;
    }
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
    chooseEmail,
    prepareEmail,
    privyModule,
    onPrivyReady,
    handlePrivyError,
    emailState,
    emailAvailable: emailState === "ready" && !!privyBridge,
  };
}
