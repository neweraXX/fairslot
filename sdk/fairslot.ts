import { encodeFunctionData, type Abi, type Address, type Hex } from "viem";
import bookAbi from "./abi/FairSlotBook.json" with { type: "json" };
import tokenAbi from "./abi/FairSlotToken.json" with { type: "json" };
import {
  signBookTyped,
  signTokenTyped,
  type Offer,
  type BookIntent,
  type CustomerAction,
  type ShopCancel,
  type RevokeOffer,
  type Withdraw,
  type Claim,
  type Permit,
} from "./typed.js";
import type { LocalAccount } from "viem";
import type { TypedSigner } from "./signer.js";
type Signer = LocalAccount | TypedSigner;
export const addresses = {
  token: "0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f" as Address,
  book: "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c" as Address,
};
type PermitData = {
  use: boolean;
  value: bigint;
  deadline: bigint;
  v: number;
  r: Hex;
  s: Hex;
};
const encode = (
  abi: Abi,
  functionName: string,
  args: readonly unknown[],
): Hex =>
  (
    encodeFunctionData as unknown as (input: {
      abi: Abi;
      functionName: string;
      args: readonly unknown[];
    }) => Hex
  )({ abi, functionName, args });
export const calldata = {
  claim: (x: {
    owner: Address;
    deadline: bigint;
    nonce: bigint;
    signature: Hex;
  }): Hex =>
    encode(tokenAbi as Abi, "claimFor", [
      x.owner,
      x.deadline,
      x.nonce,
      x.signature,
    ]),
  book: (x: {
    offer: Offer;
    shopSignature: Hex;
    intent: BookIntent;
    ownerSignature: Hex;
    permit: PermitData;
  }): Hex =>
    encode(bookAbi as Abi, "book", [
      x.offer,
      x.shopSignature,
      x.intent,
      x.ownerSignature,
      x.permit,
    ]),
  cancel: (action: CustomerAction, signature: Hex): Hex =>
    encode(bookAbi as Abi, "cancel", [action, signature]),
  shopCancel: (action: ShopCancel, signature: Hex): Hex =>
    encode(bookAbi as Abi, "shopCancel", [action, signature]),
  rate: (action: CustomerAction, signature: Hex): Hex =>
    encode(bookAbi as Abi, "rate", [action, signature]),
  settle: (bookingId: Hex): Hex =>
    encode(bookAbi as Abi, "settle", [bookingId]),
  withdraw: (action: Withdraw, signature: Hex): Hex =>
    encode(bookAbi as Abi, "withdraw", [action, signature]),
  revokeOffer: (action: RevokeOffer, signature: Hex): Hex =>
    encode(bookAbi as Abi, "revokeOffer", [action, signature]),
  approve: (spender: Address, amount: bigint): Hex =>
    encode(tokenAbi as Abi, "approve", [spender, amount]),
  bookSelf: (offer: Offer, shopSignature: Hex, nonce: bigint): Hex =>
    encode(bookAbi as Abi, "bookSelf", [offer, shopSignature, nonce]),
  cancelSelf: (bookingId: Hex): Hex =>
    encode(bookAbi as Abi, "cancelSelf", [bookingId]),
};
export const signatures = {
  offer: (account: Signer, chainId: number, message: Offer) =>
    signBookTyped(account, addresses.book, chainId, "Offer", message),
  bookIntent: (account: Signer, chainId: number, message: BookIntent) =>
    signBookTyped(account, addresses.book, chainId, "BookIntent", message),
  customerAction: (account: Signer, chainId: number, message: CustomerAction) =>
    signBookTyped(account, addresses.book, chainId, "CustomerAction", message),
  shopCancel: (account: Signer, chainId: number, message: ShopCancel) =>
    signBookTyped(account, addresses.book, chainId, "ShopCancel", message),
  revokeOffer: (account: Signer, chainId: number, message: RevokeOffer) =>
    signBookTyped(account, addresses.book, chainId, "RevokeOffer", message),
  withdraw: (account: Signer, chainId: number, message: Withdraw) =>
    signBookTyped(account, addresses.book, chainId, "Withdraw", message),
  claim: (account: Signer, chainId: number, message: Claim) =>
    signTokenTyped(account, addresses.token, chainId, "Claim", message),
  permit: (account: Signer, chainId: number, message: Permit) =>
    signTokenTyped(account, addresses.token, chainId, "Permit", message),
};
