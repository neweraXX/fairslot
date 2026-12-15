import { keccak256 } from "viem";
import { hashOffer, type Offer } from "@sdk/typed";
import { config } from "../config";
import type { Slot } from "./format";

export const sampleSlots: Slot[] = ["room-1", "room-2", "room-3"].map(
  (room, index) => {
    const start =
      Math.floor(Date.now() / 1000 / 1800) * 1800 + (index + 2) * 1800;
    const offer: Offer = {
      shop: config.shopAddress,
      resourceId: keccak256(new TextEncoder().encode(room)),
      start: BigInt(start),
      end: BigInt(start + 1800),
      deposit: config.deposit,
      cancelBy: BigInt(start - 1200),
      feeBps: config.feeBps,
      offerId: BigInt(index + 1),
      expiry: BigInt(start - 600),
    };
    return {
      id: room,
      room: `Treatment room ${index + 1}`,
      start,
      end: start + 1800,
      cancelBy: start - 1200,
      offerHash: hashOffer(offer),
      offer,
    };
  },
);
