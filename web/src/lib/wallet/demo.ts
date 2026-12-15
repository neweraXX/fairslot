import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { fromLocalAccount } from "@sdk/signer";
import type { WalletConnection } from "./types";
const keyName = "fairslot.demo-wallet";
export function connectDemoWallet(): WalletConnection {
  let key: `0x${string}`;
  try {
    key = (localStorage.getItem(keyName) ??
      generatePrivateKey()) as `0x${string}`;
    localStorage.setItem(keyName, key);
  } catch {
    key = generatePrivateKey();
  }
  const account = privateKeyToAccount(key);
  return {
    kind: "demo",
    address: account.address,
    signer: fromLocalAccount(account),
    disconnect() {},
  };
}
export function exportDemoWalletKey() {
  try {
    return localStorage.getItem(keyName);
  } catch {
    return null;
  }
}
