// Server-only: the signed-in customer's "Your data" page (B6): downloads, pause and deletion.
import type { PrivacyOverview } from "@beavent/venue";
import { customerApi } from "@/lib/customer/session";

export type PrivacyLoad =
  { state: "signedOut" } | { state: "error" } | { state: "ok"; overview: PrivacyOverview };

export async function loadPrivacy(language: string): Promise<PrivacyLoad> {
  const api = await customerApi(language);
  if (!api) return { state: "signedOut" };
  const result = await api.GET("/v1/me/privacy").catch(() => null);
  if (!result) return { state: "error" };
  if (result.response.status === 401) return { state: "signedOut" };
  return result.data ? { state: "ok", overview: result.data } : { state: "error" };
}
