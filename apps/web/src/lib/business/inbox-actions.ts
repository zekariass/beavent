"use server";

import type { InboxPage } from "@beavent/venue";
import { portalApi } from "@/lib/business/session";

export type InboxResult = { ok: true } | { ok: false };

const lang = (language: string) => (language === "am" ? "am" : "en");

/** The number on the bell: `null` when it could not be read (the bell then shows no number). */
export async function businessUnreadCount(language: string): Promise<number | null> {
  const api = await portalApi(language);
  const { data } = await api.GET("/v1/me/inbox/unread").catch(() => ({ data: undefined }));
  return data?.unread ?? null;
}

/** The next, older page of the inbox. */
export async function businessInboxMore(
  language: string,
  cursor: string,
): Promise<{ ok: true; page: InboxPage } | { ok: false }> {
  const api = await portalApi(language);
  const result = await api
    .GET("/v1/me/inbox", { params: { query: { language: lang(language), cursor } } })
    .catch(() => null);
  return result?.data ? { ok: true, page: result.data } : { ok: false };
}

export async function businessInboxMarkRead(language: string, id: string): Promise<InboxResult> {
  const api = await portalApi(language);
  const result = await api
    .POST("/v1/me/inbox/{itemId}/read", { params: { path: { itemId: id } } })
    .catch(() => null);
  return result?.response.ok ? { ok: true } : { ok: false };
}

export async function businessInboxMarkAllRead(language: string): Promise<InboxResult> {
  const api = await portalApi(language);
  const result = await api.POST("/v1/me/inbox/read-all").catch(() => null);
  return result?.response.ok ? { ok: true } : { ok: false };
}

export async function businessInboxDismiss(language: string, id: string): Promise<InboxResult> {
  const api = await portalApi(language);
  const result = await api
    .DELETE("/v1/me/inbox/{itemId}", { params: { path: { itemId: id } } })
    .catch(() => null);
  // Already gone counts as removed.
  return result?.response.ok || result?.response.status === 404 ? { ok: true } : { ok: false };
}
