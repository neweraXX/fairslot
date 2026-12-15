import {
  fromEip1193,
  UserRejected,
  Unauthorized,
  type Eip1193Provider,
} from "@sdk/signer";
import type { Address } from "viem";
import { config } from "../../config";
import type { DiscoveredWallet } from "./eip6963";
import type { WalletConnection } from "./types";
export async function connectBrowserWallet(
  wallet: DiscoveredWallet,
  onInvalidated: () => void = () => {},
): Promise<WalletConnection> {
  const provider = wallet.provider as Eip1193Provider & {
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeListener?: (
      event: string,
      listener: (...args: unknown[]) => void,
    ) => void;
  };
  const accounts = (await provider.request({
    method: "eth_requestAccounts",
  })) as Address[];
  if (!accounts[0]) throw new Error("NoAccount");
  const switchChain = async () => {
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: `0x${config.chainId.toString(16)}` }],
      });
    } catch (error) {
      const code = Number((error as { code?: unknown })?.code);
      if (code === 4902) {
        await provider.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: `0x${config.chainId.toString(16)}`,
              chainName: "Pharos Atlantic",
              nativeCurrency: { name: "PROS", symbol: "PROS", decimals: 18 },
              rpcUrls: [config.rpcUrl],
              blockExplorerUrls: [config.explorerUrl],
            },
          ],
        });
        await provider.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: `0x${config.chainId.toString(16)}` }],
        });
      } else if (code === 4100) {
        await provider.request({
          method: "wallet_requestPermissions",
          params: [{ eth_accounts: {} }],
        });
        const fresh = (await provider.request({
          method: "eth_accounts",
        })) as Address[];
        if (!fresh[0]) throw error;
        if (fresh[0].toLowerCase() !== accounts[0]!.toLowerCase()) {
          onInvalidated();
          throw new Error("AccountChanged");
        }
        await provider.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: `0x${config.chainId.toString(16)}` }],
        });
      } else if (code === 4001)
        throw Object.assign(new Error("UserRejected"), { code });
      else throw error;
    }
  };
  await switchChain();
  if (
    Number(
      BigInt((await provider.request({ method: "eth_chainId" })) as string),
    ) !== config.chainId
  )
    throw new Error("ChainNotAdded");
  const address =
    ((await provider.request({ method: "eth_accounts" })) as Address[])[0] ??
    accounts[0];
  const accountChanged = (...values: unknown[]) => {
    const next = values[0] as Address[] | undefined;
    if (String(next?.[0]).toLowerCase() !== address.toLowerCase())
      onInvalidated();
  };
  const chainChanged = () => onInvalidated();
  provider.on?.("accountsChanged", accountChanged);
  provider.on?.("chainChanged", chainChanged);
  const baseSigner = fromEip1193(provider, address);
  const signer = {
    address,
    async signTypedData(typed: Parameters<typeof baseSigner.signTypedData>[0]) {
      try {
        return await baseSigner.signTypedData(typed);
      } catch (error) {
        if (!(error instanceof Unauthorized)) throw error;
        await provider.request({
          method: "wallet_requestPermissions",
          params: [{ eth_accounts: {} }],
        });
        const fresh = (await provider.request({
          method: "eth_accounts",
        })) as Address[];
        if (!fresh[0] || fresh[0].toLowerCase() !== address.toLowerCase()) {
          onInvalidated();
          throw new Error("AccountChanged");
        }
        try {
          return await baseSigner.signTypedData(typed);
        } catch (retryError) {
          if (retryError instanceof UserRejected) throw retryError;
          throw retryError;
        }
      }
    },
  };
  return {
    kind: "browser",
    address,
    signer,
    disconnect() {
      provider.removeListener?.("accountsChanged", accountChanged);
      provider.removeListener?.("chainChanged", chainChanged);
    },
  };
}
