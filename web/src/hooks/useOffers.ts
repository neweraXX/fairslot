import { useCallback, useEffect, useRef, useState } from "react";
import { isHeadStale } from "@sdk/offer-check";
import { hashOffer, type Offer } from "@sdk/typed";
import { latestBlock } from "../lib/chain";
import { getOffers, type RelayOffer } from "../lib/relay";
import { configuredResourceIds, verifyRelayOffers } from "../lib/verifyOffer";
import type { Slot } from "../ui/format";

const CACHE_KEY = "fairslot.offers-cache.v1";
const CACHE_TTL_MS = 10 * 60_000;

// The manifest is only a list of signed offers; every slot is still checked on chain
// before it is shown, so showing a recent copy first is safe and avoids waiting for a sleeping relay.
function readCache(): RelayOffer[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (!raw || Date.now() - raw.savedAt > CACHE_TTL_MS || !Array.isArray(raw.offers)) return null;
    return raw.offers.length ? (raw.offers as RelayOffer[]) : null;
  } catch { return null; }
}
function writeCache(offers: RelayOffer[]) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), offers })); } catch { /* storage full or blocked */ }
}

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
    const cached = readCache();
    let shownFromCache = false;
    if (cached) {
      try {
        const head = await latestBlock();
        const checked = await checkOffers(cached, head);
        if (id === requestId.current) {
          setSlots(checked);
          setHeadTimestamp(Number(head.timestamp));
          setHeadStale(isHeadStale({ timestamp: head.timestamp }, Date.now()));
          setLoadingOffers(false);
          shownFromCache = checked.length > 0;
          if (shownFromCache) { clearTimeout(slow); setWakingAttempt(null); }
        }
      } catch { /* fall through to the live fetch */ }
    }
    try {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const manifest = await getOffers(1);
          const head = await latestBlock();
          const checked = await checkOffers(manifest.offers, head);
          writeCache(manifest.offers);
          if (id === requestId.current) {
            setSlots(checked);
            setHeadTimestamp(Number(head.timestamp));
            setHeadStale(isHeadStale({ timestamp: head.timestamp }, Date.now()));
          }
          return;
        } catch {
          if (id !== requestId.current) return;
          if (attempt === 3) {
            if (!shownFromCache) {
              setSlots([]);
              setRelayError(true);
            }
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

async function checkOffers(
  rows: RelayOffer[],
  head: { number: bigint; timestamp: bigint },
): Promise<Slot[]> {
  if (rows.length === 0) return [];
  const offers = rows.map((row) => toOffer(row.offer));
  const results = await verifyRelayOffers(
    rows.map((row, index) => ({ offer: offers[index]!, shopSignature: row.shopSignature })),
    configuredResourceIds(),
    head,
  );
  const checked = rows.map((row, index) => {
    const offer = offers[index]!;
    const verified = results[index]!;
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
  });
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
