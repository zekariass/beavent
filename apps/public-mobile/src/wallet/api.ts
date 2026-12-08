// The wallet's calls to the API, shaped for sync.ts: every call answers with a value or with why not. A request that gets
// no answer at all (no connection) is "offline"; the app never treats any other failure as offline.
import type { ApiClient } from "@beavent/api-client";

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
  };
}
