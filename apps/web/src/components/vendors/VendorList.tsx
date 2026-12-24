"use client";

import { useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import { vendorPath, type VendorCard as Vendor } from "@beavent/venue/vendors";
import { VendorCard } from "@/components/vendors/VendorCard";
import { translator } from "@/lib/i18n";
import { moreVendors } from "@/lib/vendors/actions";
import type { ListFilters } from "@/lib/vendors/data";

/**
 * The vendors of a category: the first page arrives with the page, "Show more" fetches the next by cursor. Key it by
 * the filters so a new search starts fresh. The date, guests and area travel on to the vendor's page and request form.
 */
export function VendorList({
  initial,
  language,
  category,
  filters,
  carry,
}: {
  initial: { items: Vendor[]; next?: string };
  language: Language;
  /** The category's code. */
  category: string;
  filters: ListFilters;
  /** The query string the vendor's page gets (`date=…&guests=…`), empty for none. */
  carry: string;
}) {
  const t = translator(language);
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.next);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();

  const more = () =>
    start(async () => {
      if (!cursor) return;
      const next = await moreVendors(language, category, filters, cursor);
      if (!next) return setFailed(true);
      setItems((all) => [...all, ...next.items]);
      setCursor(next.next);
      setFailed(false);
    });

  return (
    <div className="flex flex-col">
      <ul className="grid grid-cols-1 gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-6">
        {items.map((vendor) => (
          <VendorCard
            key={vendor.id}
            vendor={vendor}
            language={language}
            href={`${vendorPath(language, category, vendor)}${carry ? `?${carry}` : ""}`}
          />
        ))}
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
          className="bv-type-label mt-6 inline-flex min-h-12 items-center justify-center self-start rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:text-fg-subtle"
        >
          {failed ? t("action.retry") : t("eventServices.list.more")}
        </button>
      ) : null}
    </div>
  );
}
