import { headers } from "next/headers";

/**
 * The public address of this site, without a trailing slash: `PUBLIC_WEB_URL` (the same setting the API reads for its
 * links) or `NEXT_PUBLIC_SITE_URL`; without either, the address the request came in on (so a local run still works).
 */
export async function siteUrl(): Promise<string> {
  const configured = process.env.PUBLIC_WEB_URL ?? process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
