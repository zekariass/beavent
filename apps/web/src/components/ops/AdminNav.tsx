"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Admin sidebar links on the midnight surface; the current page is a solid primary pill. */
export function AdminNav({
  items,
  label,
  home,
}: {
  items: readonly { href: string; label: string }[];
  label: string;
  /** The overview's own URL: it is current only on an exact match. */
  home: string;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="flex flex-row flex-wrap gap-1 md:flex-col">
      {items.map((item) => {
        const current =
          item.href === home
            ? pathname === home || pathname === `${home}/`
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={current ? "page" : undefined}
            className={`bv-type-label flex min-h-10 items-center rounded-lg px-3 ${
              current ? "bg-primary font-semibold text-on-primary" : "hover:bg-surface/10"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
