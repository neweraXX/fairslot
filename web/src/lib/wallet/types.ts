import type { Address } from "viem";
import type { TypedSigner } from "@sdk/signer";
export interface WalletConnection {
  kind: "browser" | "privy" | "demo";
  address: Address;
  signer: TypedSigner;
  disconnect(): void;
}
