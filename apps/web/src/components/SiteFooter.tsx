"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isLanguage, LANGUAGE_NAMES, type Language } from "@beavent/i18n";
import { SITE_LANGUAGES } from "@/lib/site-languages";
import { Wordmark } from "@/components/Wordmark";
import { translator } from "@/lib/i18n";
import { searchHref } from "@/lib/search-filters";
import { eventServicesPath } from "@beavent/venue/vendors";

type FooterLink = { label: string; href?: string };

/** Where the footer does not belong: the business console (its own shell) and the booking steps (a focused flow). */
const hidden = (rest: string) =>
  rest.startsWith("/business") || /^\/b\/[^/]+\/[^/]+\/book(\/|$)/.test(rest);

/**
 * The public site's footer (W-PU footer). It is one component in the layout; it reads the path to know the language
 * and to keep the reader on the same page when the language changes. Every link goes to a page that exists.
 */
export function SiteFooter() {
  const pathname = usePathname() ?? "";
  const [, first = "", ...restParts] = pathname.split("/");
  if (!isLanguage(first)) return null;
  const language: Language = first;
  const rest = restParts.length > 0 ? `/${restParts.join("/")}` : "";
  if (hidden(rest)) return null;
  const t = translator(language);

  const groups: { title: string; links: FooterLink[] }[] = [
    {
      title: t("footer.book"),
      links: [
        { label: t("footer.hair"), href: searchHref(language, { q: t("footer.hair") }) },
        { label: t("footer.braids"), href: searchHref(language, { q: t("footer.braids") }) },
        { label: t("footer.nails"), href: searchHref(language, { q: t("footer.nails") }) },
        { label: t("footer.massage"), href: searchHref(language, { q: t("footer.massage") }) },
      ],
    },
    {
      title: t("footer.goOut"),
      links: [
        { label: t("footer.thisWeekend"), href: searchHref(language, { scope: "events" }) },
        {
          label: t("footer.music"),
          href: searchHref(language, { scope: "events", q: t("footer.music") }),
        },
        {
          label: t("footer.comedy"),
          href: searchHref(language, { scope: "events", q: t("footer.comedy") }),
        },
        {
          label: t("footer.classes"),
          href: searchHref(language, { scope: "events", q: t("footer.classes") }),
        },
        { label: t("eventServices.entry.title"), href: eventServicesPath(language) },
      ],
    },
    {
      title: t("footer.business"),
      links: [
        { label: t("nav.listBusiness"), href: `/${language}/business` },
        { label: t("footer.sellTickets"), href: `/${language}/business` },
        { label: t("footer.pricing"), href: `/${language}/pricing` },
        { label: t("footer.partnerHelp"), href: `/${language}/partner-help` },
      ],
    },
    {
      title: t("footer.beavent"),
      links: [
        { label: t("footer.about"), href: `/${language}/about` },
        { label: t("footer.help"), href: `/${language}/help` },
        { label: t("footer.terms"), href: `/${language}/terms` },
        { label: t("footer.privacy"), href: `/${language}/privacy` },
      ],
    },
  ];

  return (
    <footer className="mt-auto bg-surface">
      <div className="bv-container flex flex-col gap-10 pt-12 pb-10">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,15rem)_repeat(4,max-content)] lg:gap-x-20">
          <div className="flex flex-col gap-3">
            <Wordmark href={`/${language}`} label={t("app.name")} size="sm" />
            <p className="bv-type-caption max-w-60 text-fg-muted">{t("footer.tagline")}</p>
          </div>
          {groups.map((group) => (
            <nav key={group.title} aria-label={group.title} className="flex flex-col gap-2.5">
              <p className="bv-type-label text-fg">{group.title}</p>
              <ul className="flex flex-col">
                {group.links.map((link) => (
                  <li key={link.label}>
                    {link.href ? (
                      <Link
                        href={link.href}
                        className="bv-type-caption inline-flex min-h-8 items-center text-fg-muted hover:text-primary focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        {link.label}
                      </Link>
                    ) : (
                      <span className="bv-type-caption inline-flex min-h-8 items-center text-fg-muted">
                        {link.label}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flex flex-col justify-between gap-3 border-t border-border pt-5 sm:flex-row">
          <p className="bv-type-caption text-fg-muted">{t("footer.legal")}</p>
          <nav
            aria-label={t("language.label")}
            className="bv-type-caption flex gap-2 text-fg-muted"
          >
            {SITE_LANGUAGES.map((code, index) => (
              <span key={code} className="flex gap-2">
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <Link
                  href={`/${code}${rest}`}
                  lang={code}
                  hrefLang={code}
                  aria-current={code === language ? "page" : undefined}
                  className={`hover:text-primary focus-visible:outline-2 focus-visible:outline-focus ${
                    code === language ? "font-semibold text-fg" : ""
                  }`}
                >
                  {LANGUAGE_NAMES[code]}
                </Link>
              </span>
            ))}
          </nav>
        </div>
      </div>
    </footer>
  );
}
