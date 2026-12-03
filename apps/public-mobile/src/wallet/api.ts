// The wallet's calls to the API, shaped for sync.ts: every call answers with a value or with why not. A request that gets
// no answer at all (no connection) is "offline"; the app never treats any other failure as offline.
import type { ApiClient } from "@beavent/api-client";

import type { Place } from "./model.ts";
import type { Outcome, WalletApi } from "./sync.ts";

/** Runs a request and sorts what came back. */
export async function outcome<T>(
  request: () => Promise<{ data?: T; response: Response }>,
): Promise<Outcome<T>> {
  try {
    const { data, response } = await request();
    if (data !== undefined) return { ok: true, value: data };
    if (response.status === 401) return { ok: false, kind: "unauthorized" };
    if (response.status === 404) return { ok: false, kind: "notFound" };
    return { ok: false, kind: "error" };
  } catch {
    return { ok: false, kind: "offline" };
  }
}

export function walletApi(api: ApiClient): WalletApi {
  return {
    async list() {
      const r = await outcome(() => api.GET("/v1/me/tickets"));
      return r.ok ? { ok: true, value: r.value.items } : r;
    },
    detail: (id) =>
      outcome(() => api.GET("/v1/me/tickets/{ticketId}", { params: { path: { ticketId: id } } })),
    async place(organizerSlug, eventSlug) {
      const r = await outcome(() =>
        api.GET("/v1/public/events/{organizerSlug}/{eventSlug}", {
          params: { path: { organizerSlug, eventSlug } },
        }),
      );
      if (!r.ok) return r.kind === "notFound" ? { ok: true, value: null } : r;
      const p = r.value.place;
      const place: Place | null = p
        ? {
            name: p.name,
            ...(p.landmark ? { landmark: p.landmark } : {}),
            ...(p.addressLine ? { addressLine: p.addressLine } : {}),
            ...(p.city ? { city: p.city } : {}),
            ...(Object.keys(p.area ?? {}).length > 0 ? { area: { ...p.area } } : {}),
          }
        : null;
      return { ok: true, value: place };
    },
  };
}
