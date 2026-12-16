import { useCallback, useEffect, useRef, useState } from "react";
import { isHeadStale } from "@sdk/offer-check";
import { hashOffer, type Offer } from "@sdk/typed";
import { latestBlock } from "../lib/chain";
import { getOffers, type RelayOffer } from "../lib/relay";
import { configuredResourceIds, verifyRelayOffer } from "../lib/verifyOffer";
import type { Slot } from "../ui/format";

export function useOffers() {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [relayError, setRelayError] = useState(false);
  const [wakingAttempt, setWakingAttempt] = useState<number | null>(null);
  const [headStale, setHeadStale] = useState(false);
  const [headTimestamp, setHeadTimestamp] = useState<number | null>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoadingOffers(true);
    setRelayError(false);
    setWakingAttempt(null);
    const slow = setTimeout(() => {
      if (id === requestId.current) setWakingAttempt(1);
    }, 1500);
    try {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const manifest = await getOffers(1);
          const [checked, head] = await Promise.all([checkOffers(manifest.offers), latestBlock()]);
          if (id === requestId.current) {
            setSlots(checked);
            setHeadTimestamp(Number(head.timestamp));
            setHeadStale(isHeadStale({ timestamp: head.timestamp }, Date.now()));
          }
          return;
        } catch {
          if (id !== requestId.current) return;
          if (attempt === 3) {
            setSlots([]);
            setRelayError(true);
            return;
          }
          setWakingAttempt(attempt + 1);
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    } finally {
      clearTimeout(slow);
      if (id === requestId.current) {
        setWakingAttempt(null);
        setLoadingOffers(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { requestId.current += 1; };
  }, [refresh]);

  useEffect(() => {
    if (headTimestamp === null) return;
    const timer = setInterval(() => {
      setHeadStale(isHeadStale({ timestamp: BigInt(headTimestamp) }, Date.now()));
    }, 15_000);
    return () => clearInterval(timer);
  }, [headTimestamp]);

  return { slots, loadingOffers, relayError, wakingAttempt, headStale, refresh };
}

async function checkOffers(rows: RelayOffer[]): Promise<Slot[]> {
  const checked = await Promise.all(rows.map(async (row) => {
    const offer = toOffer(row.offer);
    const verified = await verifyRelayOffer(offer, row.shopSignature, configuredResourceIds());
    if (verified.errors.some((error) => error !== "CANCEL_DEADLINE_TOO_CLOSE")) return null;
    return {
      id: offer.resourceId,
      room: row.resourceName.replace(/^room-/, "Treatment room "),
      start: Number(offer.start),
      end: Number(offer.end),
      cancelBy: Number(offer.cancelBy),
      headTimestamp: Number(verified.blockTimestamp),
      offerHash: hashOffer(offer),
      offer,
      signature: row.shopSignature,
    } as Slot;
  }));
  return checked.filter((slot): slot is Slot => !!slot);
}

function toOffer(value: RelayOffer["offer"]): Offer {
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      ["start", "end", "deposit", "cancelBy", "offerId", "expiry"].includes(
        key,
      )
        ? BigInt(field as string)
        : field,
    ]),
  ) as Offer;
}
