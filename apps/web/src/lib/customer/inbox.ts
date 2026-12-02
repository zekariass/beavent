// Server-only: the signed-in customer's inbox (plan 8.4).
import type { InboxPage } from "@beavent/venue";
import { customerApi } from "@/lib/customer/session";

export type InboxState =
  { state: "signedOut" } | { state: "error" } | { state: "ok"; page: InboxPage };

/** The first page of the inbox, newest first; `signedOut` when nobody is signed in or the session ended. */
export async function loadInbox(language: string): Promise<InboxState> {
  const api = await customerApi(language);
  if (!api) return { state: "signedOut" };
  const result = await api
    .GET("/v1/me/inbox", { params: { query: { language: language === "am" ? "am" : "en" } } })
    .catch(() => null);
  if (result?.response.status === 401) return { state: "signedOut" };
  return result?.data ? { state: "ok", page: result.data } : { state: "error" };
}
