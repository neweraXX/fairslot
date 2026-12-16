import { useCallback, useEffect, useRef, useState } from "react";
import { hashOffer, type Offer } from "@sdk/typed";
import { getOffers, type RelayOffer } from "../lib/relay";
import { configuredResourceIds, verifyRelayOffer } from "../lib/verifyOffer";
import type { Slot } from "../ui/format";

export function useOffers() {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [relayError, setRelayError] = useState(false);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoadingOffers(true);
    setRelayError(false);
    await getOffers()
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
        if (id === requestId.current) setSlots(checked.filter((slot): slot is Slot => !!slot));
      })
      .catch(() => {
        if (id === requestId.current) setRelayError(true);
      })
      .finally(() => {
        if (id === requestId.current) setLoadingOffers(false);
      });
  }, []);

  useEffect(() => {
    void refresh();
    return () => { requestId.current += 1; };
  }, [refresh]);

  return { slots, loadingOffers, relayError, refresh };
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
