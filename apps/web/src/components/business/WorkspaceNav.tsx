"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LANGUAGE_NAMES, type Language } from "@beavent/i18n";
import type { ReactNode } from "react";
import { SITE_LANGUAGES } from "@/lib/site-languages";

export interface NavGroup {
  /** Group heading; the groups of one business are shown or hidden by what it does (its capabilities). */
  heading: string;
  /** A link (address, text); a third `true` marks the current page only when the address matches exactly (an overview). */
  links: readonly (
    readonly [href: string, text: string] | readonly [href: string, text: string, exact: true]
  )[];
}

/**
 * Console sidebar navigation: links grouped by capability, the current page marked (primarySubtle + primary).
 * Below 1024 px the groups run in one scrolling row and the headings are hidden.
 */
export function WorkspaceNav({ groups, label }: { groups: readonly NavGroup[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={label}
      className="flex gap-x-1 overflow-x-auto lg:flex-col lg:gap-y-5 lg:overflow-visible"
    >
      {groups.map((group) => (
        <div key={group.heading} className="flex shrink-0 gap-1 lg:flex-col lg:gap-0.5">
          <p className="bv-type-caption hidden px-3 pb-1 text-fg-muted lg:block">{group.heading}</p>
          {group.links.map(([href, text, exact]) => {
            const current = pathname === href || (!exact && pathname.startsWith(`${href}/`));
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? "page" : undefined}
                className={`bv-type-label flex min-h-9 shrink-0 items-center rounded-lg px-3 ${
                  current
                    ? "bg-primary-subtle font-semibold text-primary"
                    : "text-fg hover:bg-surface-pressed"
                }`}
              >
                {text}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** The same page in each language: the first path segment is the language. */
export function LanguageLinks({ current, label }: { current: Language; label: string }) {
  const pathname = usePathname();
  const rest = pathname.split("/").slice(2).join("/");
  return (
    <nav aria-label={label} className="bv-type-caption flex flex-wrap gap-x-3 gap-y-1">
      {SITE_LANGUAGES.map((language) => (
        <Link
          key={language}
          href={`/${language}/${rest}`}
          lang={language}
          hrefLang={language}
          aria-current={language === current ? "page" : undefined}
          className={`inline-flex min-h-8 items-center ${
            language === current ? "font-semibold text-fg" : "text-fg-muted hover:text-fg"
          }`}
        >
          {LANGUAGE_NAMES[language]}
        </Link>
      ))}
    </nav>
  );
}

/** The content column: wide for the calendar and an event's tabs, reading width elsewhere. */
export function ConsoleMain({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const wide = /\/o\/[^/]+\/(calendar|events\/[^/]+)(\/|$)/.test(pathname);
  return (
    <main
      className={`flex w-full flex-1 flex-col gap-8 px-6 py-8 lg:px-12 lg:py-10 ${
        wide ? "max-w-[78rem]" : "max-w-[62rem]"
      }`}
    >
      {children}
    </main>
  );
}
