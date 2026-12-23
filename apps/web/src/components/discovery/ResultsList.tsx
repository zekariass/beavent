"use client";

import { useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import type { SearchPage } from "@beavent/venue";
import { EventCard } from "@/components/discovery/EventCard";
import { EventResultRow } from "@/components/discovery/EventResultRow";
import { VenueCard } from "@/components/discovery/VenueCard";
import { VenueResultRow } from "@/components/discovery/VenueResultRow";
import { translator } from "@/lib/i18n";
import { morePlaces } from "@/app/(site)/[lang]/search/actions";

/**
 * The places of a search: the first page arrives with the page, "Show more" fetches the next by cursor (S-02
 * pagination), and the end of the list says how many there were. Key it by the query so a new search starts fresh.
 */
export function ResultsList({
  initial,
  language,
  query,
  scope,
  saved,
  layout = "list",
}: {
  initial: SearchPage;
  language: Language;
  /** The page's own query string, to repeat the same search for the next page. */
  query: string;
  scope: { category?: string; area?: string };
  /** For the hearts: whether the person is signed in and which places they saved. */
  saved?: { signedIn: boolean; ids: string[] };
  /** Rows with dividers beside the map, or a grid of image-led cards (the category pages). */
  layout?: "list" | "grid";
}) {
  const t = translator(language);
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const total = initial.total ?? items.length;

  const more = () =>
    start(async () => {
      if (!cursor) return;
      try {
        const next = await morePlaces(query, cursor, scope);
        setItems((all) => [...all, ...next.items]);
        setCursor(next.nextCursor);
        setFailed(false);
      } catch {
        setFailed(true);
      }
    });

  return (
    <div className="flex flex-col">
      <ul
        className={
          layout === "grid" ? "grid grid-cols-2 gap-x-4 gap-y-8 lg:grid-cols-4 lg:gap-x-6" : "grid"
        }
      >
        {items.map((item) => {
          const save = saved
            ? { signedIn: saved.signedIn, saved: saved.ids.includes(item.locationId ?? "") }
            : undefined;
          if (item.kind === "EVENT")
            return layout === "grid" ? (
              <EventCard key={item.id} item={item} language={language} />
            ) : (
              <EventResultRow key={item.id} item={item} language={language} />
            );
          return layout === "grid" ? (
            <VenueCard key={item.id} item={item} language={language} save={save} />
          ) : (
            <VenueResultRow key={item.id} item={item} language={language} save={save} />
          );
        })}
      </ul>
      {failed ? (
        <p role="alert" className="bv-type-label pt-4 text-danger">
          {t("results.moreError")}
        </p>
      ) : null}
      {cursor ? (
        <button
          type="button"
          onClick={more}
          disabled={pending}
          className="bv-type-label mt-4 inline-flex min-h-12 items-center justify-center self-start rounded-md text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:text-fg-subtle"
        >
          {failed ? t("action.retry") : t("results.showMore")}
        </button>
      ) : items.length > 0 ? (
        <p className="bv-type-caption pt-6 text-fg-muted">{t("results.end", { count: total })}</p>
      ) : null}
    </div>
  );
}
