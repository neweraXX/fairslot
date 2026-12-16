import { useEffect, useRef, useState, type ReactNode } from "react";
import { PrivyProvider, useLogin, usePrivy, useSignTypedData, useWallets } from "@privy-io/react-auth";
import { defineChain, isAddress, type Address } from "viem";
import { fromSignFunction, signAndVerify, UserRejected, type TypedData } from "@sdk/signer";
import { config } from "../../config";
import { isOriginError, isPrivyExit, isPrivyNetworkError, type PrivyBridge } from "./privy";
import type { WalletConnection } from "./types";

const atlantic = defineChain({
  id: config.chainId,
  name: "Pharos Atlantic",
  nativeCurrency: { name: "PROS", symbol: "PROS", decimals: 18 },
  rpcUrls: { default: { http: [config.rpcUrl] } },
  blockExplorers: { default: { name: "PharosScan", url: config.explorerUrl } },
});

type Pending = { resolve: (value: WalletConnection) => void; reject: (error: Error) => void };

function Bridge({ onReady, onError }: {
  onReady: (bridge: PrivyBridge | null) => void;
  onError: (error: Error) => void;
}) {
  const { ready, authenticated, error, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { signTypedData } = useSignTypedData();
  const pending = useRef<Pending | null>(null);
  const signRef = useRef(signTypedData);
  const logoutRef = useRef(logout);
  const [loginRevision, setLoginRevision] = useState(0);
  const { login } = useLogin({
    onComplete: () => setLoginRevision((value) => value + 1),
    onError: (code) => {
      const cause = isPrivyExit(code) ? new UserRejected() : new Error(String(code));
      pending.current?.reject(cause);
      pending.current = null;
      if (isOriginError(cause) || isPrivyNetworkError(cause)) onError(cause);
    },
  });
  const loginRef = useRef(login);
  signRef.current = signTypedData;
  logoutRef.current = logout;
  loginRef.current = login;
  const embedded = wallets.find((wallet) => wallet.type === "ethereum"
    && wallet.walletClientType === "privy" && isAddress(wallet.address));

  useEffect(() => { if (error) onError(error); }, [error, onError]);
  useEffect(() => {
    if (!pending.current || !ready || !walletsReady || !authenticated) return;
    if (!embedded) return;
    const address = embedded.address as Address;
    const signer = fromSignFunction(address, async (normalized) => {
      try {
        const result = await signRef.current(normalized as Parameters<typeof signTypedData>[0], {
          address,
          // One click on "Confirm booking" is the consent; the app already showed every detail.
          uiOptions: { showWalletUIs: false },
        });
        return result.signature as `0x${string}`;
      } catch (cause) {
        if (isPrivyExit(cause)) throw new UserRejected();
        throw cause;
      }
    });
    const verifiedSigner = {
      address,
      signTypedData: (typed: TypedData) => signAndVerify(signer, typed),
    };
    pending.current.resolve({
      kind: "privy", address, signer: verifiedSigner,
      disconnect() { void logoutRef.current(); },
    });
    pending.current = null;
  }, [authenticated, embedded, loginRevision, ready, walletsReady]);

  useEffect(() => {
    if (!pending.current || !ready || !walletsReady || !authenticated || embedded) return;
    const timer = window.setTimeout(() => {
      pending.current?.reject(new Error("Privy embedded wallet unavailable"));
      pending.current = null;
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [authenticated, embedded, loginRevision, ready, walletsReady]);

  useEffect(() => {
    if (!ready || error) return;
    const bridge: PrivyBridge = {
      login: () => new Promise<WalletConnection>((resolve, reject) => {
        if (pending.current) return reject(new Error("Login already in progress"));
        pending.current = { resolve, reject };
        try { loginRef.current({ loginMethods: ["email"] }); }
        catch (cause) { pending.current = null; reject(cause); }
      }),
      logout: () => logoutRef.current(),
    };
    onReady(bridge);
    return () => onReady(null);
  }, [error, onReady, ready]);
  return null;
}

export function PrivyRuntime({ children, onReady, onError }: {
  children: ReactNode;
  onReady: (bridge: PrivyBridge | null) => void;
  onError: (error: Error) => void;
}) {
  return <PrivyProvider appId={config.privyAppId} config={{
    loginMethods: ["email"],
    supportedChains: [atlantic], defaultChain: atlantic,
    embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
  }}><Bridge onReady={onReady} onError={onError} />{children}</PrivyProvider>;
}
