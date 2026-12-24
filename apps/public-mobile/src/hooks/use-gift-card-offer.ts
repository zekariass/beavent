import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useEffect, useState } from "react";

/**
 * What gift cards can be bought at a place (`undefined` while loading, `null` when the business does not sell them or the
 * question failed: the link is then simply left out, the page does not break).
 */
export function useGiftCardOffer(locationId: string): Schemas["GiftCardOffer"] | null | undefined {
  const { api } = useApp();
  const [offer, setOffer] = useState<Schemas["GiftCardOffer"] | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    api
      .GET("/v1/public/locations/{locationId}/gift-cards", { params: { path: { locationId } } })
      .then(({ data }) => !cancelled && setOffer(data?.available ? data : null))
      .catch(() => !cancelled && setOffer(null));
    return () => {
      cancelled = true;
    };
  }, [api, locationId]);
  return offer;
}
