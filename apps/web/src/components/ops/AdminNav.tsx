"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Admin sidebar links on the midnight surface; the current page is a solid primary pill. Below 768 px the links run in one
 * scrolling row (like the business console's navigation) with the current page scrolled into view.
 */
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
  const currentLink = useRef<HTMLAnchorElement>(null);
  // The most specific entry wins: /marketplace/events marks its own entry, not Marketplace.
  const matches = (href: string) =>
    href === home
      ? pathname === home || pathname === `${home}/`
      : pathname === href || pathname.startsWith(`${href}/`);
  const currentHref = items
    .filter((item) => matches(item.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  useEffect(() => {
    currentLink.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [currentHref]);
  return (
    <nav
      aria-label={label}
      className="flex flex-row gap-1 overflow-x-auto md:flex-col md:overflow-visible"
    >
      {items.map((item) => {
        const current = item.href === currentHref;
        return (
          <Link
            key={item.href}
            ref={current ? currentLink : undefined}
            href={item.href}
            aria-current={current ? "page" : undefined}
            className={`bv-type-label flex min-h-11 shrink-0 items-center whitespace-nowrap md:min-h-9 rounded-lg px-3 ${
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
