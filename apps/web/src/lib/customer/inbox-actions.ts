"use server";

import type { InboxPage } from "@beavent/venue";
import { customerApi } from "@/lib/customer/session";

export type InboxResult = { ok: true } | { ok: false; signedOut: boolean };

const lang = (language: string) => (language === "am" ? "am" : "en");

/** The number on the bell: `null` when nobody is signed in or it could not be read (the bell then shows no number). */
export async function inboxUnreadCount(language: string): Promise<number | null> {
  const api = await customerApi(language);
  if (!api) return null;
  const { data } = await api.GET("/v1/me/inbox/unread").catch(() => ({ data: undefined }));
  return data?.unread ?? null;
}

/** The next, older page of the inbox. */
export async function inboxMore(
  language: string,
  cursor: string,
): Promise<{ ok: true; page: InboxPage } | { ok: false; signedOut: boolean }> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const result = await api
    .GET("/v1/me/inbox", { params: { query: { language: lang(language), cursor } } })
    .catch(() => null);
  if (result?.data) return { ok: true, page: result.data };
  return { ok: false, signedOut: result?.response.status === 401 };
}

export async function inboxMarkRead(language: string, id: string): Promise<InboxResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const result = await api
    .POST("/v1/me/inbox/{itemId}/read", { params: { path: { itemId: id } } })
    .catch(() => null);
  if (result?.response.status === 401) return { ok: false, signedOut: true };
  return result?.response.ok ? { ok: true } : { ok: false, signedOut: false };
}

export async function inboxMarkAllRead(language: string): Promise<InboxResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const result = await api.POST("/v1/me/inbox/read-all").catch(() => null);
  if (result?.response.status === 401) return { ok: false, signedOut: true };
  return result?.response.ok ? { ok: true } : { ok: false, signedOut: false };
}

export async function inboxDismiss(language: string, id: string): Promise<InboxResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const result = await api
    .DELETE("/v1/me/inbox/{itemId}", { params: { path: { itemId: id } } })
    .catch(() => null);
  if (result?.response.status === 401) return { ok: false, signedOut: true };
  // Already gone counts as removed.
  return result?.response.ok || result?.response.status === 404
    ? { ok: true }
    : { ok: false, signedOut: false };
}
