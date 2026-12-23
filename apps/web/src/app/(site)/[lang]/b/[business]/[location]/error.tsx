"use client";

import { useParams } from "next/navigation";
import { isLanguage } from "@beavent/i18n";
import { translator } from "@/lib/i18n";

/** Loading the venue failed: say so and offer a retry; the page itself is still reachable (S-04 error state). */
export default function VenueError({ reset }: { error: Error; reset: () => void }) {
  const lang = useParams<{ lang: string }>().lang;
  const t = translator(isLanguage(lang) ? lang : "am");
  return (
    <main className="bv-column flex flex-1 flex-col items-start justify-center gap-4 py-16">
      <p role="alert" className="bv-type-title2 text-fg">
        {t("venue.error")}
      </p>
      <button
        type="button"
        onClick={reset}
        className="bv-type-label inline-flex min-h-12 items-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-focus"
      >
        {t("action.retry")}
      </button>
    </main>
  );
}
