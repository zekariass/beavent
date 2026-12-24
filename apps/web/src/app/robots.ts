import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

/**
 * The public site and the business console's landing page are indexable; signed-in console pages are not. (The admin
 * console is never listed here: its URL is secret and its responses carry X-Robots-Tag: noindex.) The sitemap lists the
 * public places, events and pages.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = await siteUrl();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/*/business/o/",
        "/*/business/orgs",
        "/*/business/onboarding",
        "/*/business/sign-in",
      ],
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}
