import { chromium } from "@playwright/test";

/**
 * Warms the two Expo dev servers before the first test. An Expo dev server builds an app's JavaScript bundle the first
 * time a browser asks for it, which takes minutes on a cold machine and would otherwise make the first mobile test of
 * each app time out. A server that does not answer is only reported, so web-only runs do not need them.
 *
 * Fetching the entry bundle is not enough: the router's layout and first screens are separate bundles (about 1,450
 * modules, 30 to 40 seconds under load) that the browser asks for only once the app runs, so the first test of an app
 * would still wait for them. A real page load asks for them too.
 */
const apps = [
  process.env.MOBILE_URL ?? "http://localhost:19006",
  process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007",
];

async function warm(origin: string): Promise<void> {
  const page = await fetch(origin, { signal: AbortSignal.timeout(60_000) });
  if (!page.ok) throw new Error(`${origin} answered ${page.status}`);
  const html = await page.text();
  const bundles = [...html.matchAll(/<script[^>]*\ssrc="([^"]+\.bundle[^"]*)"/g)].map((m) =>
    m[1]!.replaceAll("&amp;", "&"),
  );
  for (const path of bundles) {
    const bundle = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(600_000) });
    if (!bundle.ok) throw new Error(`${origin}${path} answered ${bundle.status}`);
    await bundle.arrayBuffer();
  }
}

async function warmScreens(origin: string): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // "networkidle" is reached when the app's layout and first screen have been bundled, downloaded and have run.
    await page.goto(origin, { waitUntil: "networkidle", timeout: 600_000 });
  } finally {
    await browser.close();
  }
}

export default async function globalSetup(): Promise<void> {
  // An app that is not running is not an error here: the specs of the other apps may still be what is being run.
  const results = await Promise.allSettled(
    apps.map(async (origin) => {
      await warm(origin);
      await warmScreens(origin);
    }),
  );
  results.forEach((result, index) => {
    if (result.status === "rejected")
      console.warn(`warm-up of ${apps[index]} skipped: ${String(result.reason)}`);
  });
}
