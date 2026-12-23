"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Admin sidebar links on the midnight surface; the current page is a solid primary pill. */
export function AdminNav({
  items,
  label,
  home,
}: {
  items: readonly {
    href: string;
    label: string;
    /** A page that belongs under the item above it. */ child?: boolean;
  }[];
  label: string;
  /** The overview's own URL: it is current only on an exact match. */
  home: string;
}) {
  const pathname = usePathname();
  // The most specific entry wins: /marketplace/events marks its own entry, not Marketplace.
  const matches = (href: string) =>
    href === home
      ? pathname === home || pathname === `${home}/`
      : pathname === href || pathname.startsWith(`${href}/`);
  const currentHref = items
    .filter((item) => matches(item.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav aria-label={label} className="flex flex-row flex-wrap gap-1 md:flex-col">
      {items.map((item) => {
        const current = item.href === currentHref;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={current ? "page" : undefined}
            className={`bv-type-label flex min-h-9 items-center rounded-lg px-3 ${
              item.child ? "md:ms-3" : ""
            } ${current ? "bg-primary font-semibold text-on-primary" : "hover:bg-surface/10"}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
