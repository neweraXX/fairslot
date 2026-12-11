import {
  encodeAbiParameters,
  keccak256,
  hashTypedData,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import { fromLocalAccount, signAndVerify, type TypedSigner } from "./signer.js";

export const CHAIN_ID = 688689;
export const BOOK_TYPES = {
  Offer: [
    { name: "shop", type: "address" },
    { name: "resourceId", type: "bytes32" },
    { name: "start", type: "uint64" },
    { name: "end", type: "uint64" },
    { name: "deposit", type: "uint128" },
    { name: "cancelBy", type: "uint64" },
    { name: "feeBps", type: "uint16" },
    { name: "offerId", type: "uint256" },
    { name: "expiry", type: "uint64" },
  ],
  BookIntent: [
    { name: "offerHash", type: "bytes32" },
    { name: "owner", type: "address" },
    { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
  CustomerAction: [
    { name: "bookingId", type: "bytes32" },
    { name: "action", type: "uint8" },
    { name: "stars", type: "uint8" },
    { name: "commentHash", type: "bytes32" },
    { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
  ShopCancel: [
    { name: "bookingId", type: "bytes32" },
    { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
  RevokeOffer: [
    { name: "offerId", type: "uint256" },
    { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
  Withdraw: [
    { name: "amount", type: "uint256" },
    { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
} as const;
export const TOKEN_TYPES = {
  Claim: [
    { name: "owner", type: "address" },
    { name: "executor", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;
export const domainBook = (chainId: number, verifyingContract: Address) =>
  ({ name: "FairSlot", version: "1", chainId, verifyingContract }) as const;
export const domainToken = (chainId: number, verifyingContract: Address) =>
  ({ name: "FairSlot USD", version: "1", chainId, verifyingContract }) as const;
export const domainRelay = (chainId: number) =>
  ({ name: "FairSlot-relay", chainId }) as const;
export type Offer = {
  shop: Address;
  resourceId: Hex;
  start: bigint;
  end: bigint;
  deposit: bigint;
  cancelBy: bigint;
  feeBps: number;
  offerId: bigint;
  expiry: bigint;
};
export type BookIntent = {
  offerHash: Hex;
  owner: Address;
  executor: Address;
  nonce: bigint;
  deadline: bigint;
};
export type CustomerAction = {
  bookingId: Hex;
  action: number;
  stars: number;
  commentHash: Hex;
  executor: Address;
  nonce: bigint;
  deadline: bigint;
};
export type ShopCancel = {
  bookingId: Hex;
  executor: Address;
  nonce: bigint;
  deadline: bigint;
};
export type RevokeOffer = {
  offerId: bigint;
  executor: Address;
  nonce: bigint;
  deadline: bigint;
};
export type Withdraw = {
  amount: bigint;
  executor: Address;
  nonce: bigint;
  deadline: bigint;
};
export type Claim = {
  owner: Address;
  executor: Address;
  nonce: bigint;
  deadline: bigint;
};
export type Permit = {
  owner: Address;
  spender: Address;
  value: bigint;
  nonce: bigint;
  deadline: bigint;
};
const offerParams = [
  { type: "bytes32" },
  { type: "address" },
  { type: "bytes32" },
  { type: "uint64" },
  { type: "uint64" },
  { type: "uint128" },
  { type: "uint64" },
  { type: "uint16" },
  { type: "uint256" },
  { type: "uint64" },
] as const;
export function hashOffer(o: Offer): Hex {
  return keccak256(
    encodeAbiParameters(offerParams, [
      keccak256(
        new TextEncoder().encode(
          "Offer(address shop,bytes32 resourceId,uint64 start,uint64 end,uint128 deposit,uint64 cancelBy,uint16 feeBps,uint256 offerId,uint64 expiry)",
        ),
      ),
      o.shop,
      o.resourceId,
      o.start,
      o.end,
      o.deposit,
      o.cancelBy,
      o.feeBps,
      o.offerId,
      o.expiry,
    ]),
  );
}
export function digestBook<K extends keyof typeof BOOK_TYPES>(
  book: Address,
  chainId: number,
  type: K,
  message: Record<string, unknown>,
): Hex {
  return hashTypedData({
    domain: domainBook(chainId, book),
    types: { [type]: BOOK_TYPES[type] } as never,
    primaryType: type,
    message,
  } as never);
}
export function digestToken<K extends keyof typeof TOKEN_TYPES>(
  token: Address,
  chainId: number,
  type: K,
  message: Record<string, unknown>,
): Hex {
  return hashTypedData({
    domain: domainToken(chainId, token),
    types: { [type]: TOKEN_TYPES[type] } as never,
    primaryType: type,
    message,
  } as never);
}
export async function signBookTyped<K extends keyof typeof BOOK_TYPES>(
  signer: LocalAccount | TypedSigner,
  book: Address,
  chainId: number,
  type: K,
  message: Record<string, unknown>,
): Promise<Hex> {
  return signAndVerify("signTypedData" in signer ? signer : fromLocalAccount(signer), {
    domain: domainBook(chainId, book),
    types: { [type]: BOOK_TYPES[type] } as never,
    primaryType: type,
    message,
  } as never);
}
export async function signTokenTyped<K extends keyof typeof TOKEN_TYPES>(
  signer: LocalAccount | TypedSigner,
  token: Address,
  chainId: number,
  type: K,
  message: Record<string, unknown>,
): Promise<Hex> {
  return signAndVerify("signTypedData" in signer ? signer : fromLocalAccount(signer), {
    domain: domainToken(chainId, token),
    types: { [type]: TOKEN_TYPES[type] } as never,
    primaryType: type,
    message,
  } as never);
}
