import Link from "next/link";
import { LANGUAGE_NAMES, type Language } from "@beavent/i18n";
import { HeaderAccount } from "@/components/customer/HeaderAccount";
import { Icon } from "@/components/Icon";
import { Wordmark } from "@/components/Wordmark";
import { translator } from "@/lib/i18n";
import { searchHref } from "@/lib/search-filters";
import { eventServicesPath } from "@beavent/venue/vendors";

/**
 * Header of the public site (W-PU header): wordmark, the places you can go, the other language, your account and
 * "List your business". `path` is the page's path after the language, so the language link keeps the reader on the
 * same page.
 */
export function SiteHeader({ language, path }: { language: Language; path: string }) {
  const t = translator(language);
  const other: Language = language === "en" ? "am" : "en";
  const nav = [
    { href: searchHref(language, {}), label: t("nav.beauty") },
    { href: searchHref(language, { scope: "events" }), label: t("nav.events") },
    { href: eventServicesPath(language), label: t("eventServices.entry.title") },
    { href: `/${language}/business`, label: t("nav.forBusinesses") },
  ];
  return (
    <header className="border-b border-border bg-background">
      <div className="bv-container flex min-h-16 flex-wrap items-center gap-x-8 gap-y-0 lg:min-h-20">
        <Wordmark href={`/${language}`} label={t("app.name")} />
        <nav
          aria-label={t("nav.primary")}
          className="order-last flex w-full items-center gap-x-6 overflow-x-auto pb-1 lg:order-none lg:w-auto lg:pb-0"
        >
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="bv-type-label inline-flex min-h-12 shrink-0 items-center text-fg hover:text-primary focus-visible:outline-2 focus-visible:outline-focus"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ms-auto flex items-center gap-1 sm:gap-3">
          <Link
            href={`/${other}${path}`}
            lang={other}
            hrefLang={other}
            aria-label={`${t("language.label")}: ${LANGUAGE_NAMES[other]}`}
            className="bv-type-label inline-flex min-h-12 items-center gap-1.5 rounded-md px-2 text-fg hover:text-primary focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon name="globe" size={18} />
            <span>{LANGUAGE_NAMES[other]}</span>
          </Link>
          <HeaderAccount language={language} />
          <Link
            href={`/${language}/business`}
            className="bv-type-label hidden min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus md:inline-flex"
          >
            {t("nav.listBusiness")}
          </Link>
        </div>
      </div>
    </header>
  );
}
