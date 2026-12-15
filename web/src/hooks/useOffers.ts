import { useEffect, useState } from "react";
import { hashOffer, type Offer } from "@sdk/typed";
import { getOffers, type RelayOffer } from "../lib/relay";
import { configuredResourceIds, verifyRelayOffer } from "../lib/verifyOffer";
import type { Slot } from "../ui/format";

export function useOffers() {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [relayError, setRelayError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingOffers(true);
    void getOffers()
      .then(async (manifest: { offers: RelayOffer[] }) => {
        const checked = await Promise.all(
          manifest.offers.map(async (row) => {
            const offer = toOffer(row.offer);
            const verified = await verifyRelayOffer(
              offer,
              row.shopSignature,
              configuredResourceIds(),
            );
            if (!verified.valid) return null;
            return {
              id: offer.resourceId,
              room: row.resourceName.replace(/^room-/, "Treatment room "),
              start: Number(offer.start),
              end: Number(offer.end),
              cancelBy: Number(offer.cancelBy),
              offerHash: hashOffer(offer),
              offer,
              signature: row.shopSignature,
            } as Slot;
          }),
        );
        if (!cancelled) setSlots(checked.filter((slot): slot is Slot => !!slot));
      })
      .catch(() => {
        if (!cancelled) setRelayError(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingOffers(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { slots, loadingOffers, relayError };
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
