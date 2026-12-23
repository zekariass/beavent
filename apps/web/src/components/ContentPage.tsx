import type { Metadata } from "next";
import Link from "next/link";
import type { Language, MessageKey } from "@beavent/i18n";
import { SiteHeader } from "@/components/SiteHeader";
import { routeLanguage, translator } from "@/lib/i18n";

/** The footer pages: slug, how many sections each has, and whether the text is a draft for a lawyer. */
export const CONTENT_PAGES = {
  about: { path: "about", sections: 3, draft: false },
  help: { path: "help", sections: 6, draft: false },
  pricing: { path: "pricing", sections: 4, draft: false },
  partnerHelp: { path: "partner-help", sections: 5, draft: false },
  terms: { path: "terms", sections: 8, draft: true },
  privacy: { path: "privacy", sections: 7, draft: true },
} as const;
export type ContentSlug = keyof typeof CONTENT_PAGES;

const key = (slug: string, rest: string) => `page.${slug}.${rest}` as MessageKey;

export async function contentMetadata(slug: ContentSlug, lang: string): Promise<Metadata> {
  const t = translator(routeLanguage(lang));
  return {
    title: `${t(key(slug, "title"))} · ${t("app.name")}`,
    description: t(key(slug, "lead")),
  };
}

/**
 * A plain text page of the public site (About, Help, Pricing, Partner help, Terms, Privacy): a title and a lead, then
 * sections of a heading and paragraphs, all from the catalogue. Terms and Privacy carry a visible draft notice until a
 * lawyer has reviewed them.
 */
export function ContentPage({ slug, language }: { slug: ContentSlug; language: Language }) {
  const t = translator(language);
  const page = CONTENT_PAGES[slug];
  return (
    <>
      <SiteHeader language={language} path={`/${page.path}`} />
      <main className="bv-container flex flex-1 flex-col gap-8 py-10 lg:py-14">
        <article className="flex max-w-2xl flex-col gap-8">
          <header className="flex flex-col gap-3">
            <h1 className="bv-type-display-web text-balance">{t(key(slug, "title"))}</h1>
            <p className="bv-type-body-web text-fg-muted">{t(key(slug, "lead"))}</p>
          </header>
          {page.draft ? (
            <div role="note" className="flex flex-col gap-1 rounded-lg bg-warning-subtle px-4 py-3">
              <p className="bv-type-label">{t("page.draft")}</p>
              <p className="bv-type-body">{t("page.draft.note")}</p>
            </div>
          ) : null}
          {Array.from({ length: page.sections }, (_, i) => i + 1).map((n) => (
            <section key={n} className="flex flex-col gap-3">
              <h2 className="bv-type-title1">{t(key(slug, `${n}.h`))}</h2>
              {t(key(slug, `${n}.p`))
                .split("\n\n")
                .map((paragraph) => (
                  <p key={paragraph} className="bv-type-body">
                    {paragraph}
                  </p>
                ))}
            </section>
          ))}
          {page.draft ? <p className="bv-type-caption text-fg-muted">{t("page.updated")}</p> : null}
          <section className="flex flex-col gap-2 border-t border-border pt-6">
            <h2 className="bv-type-title2">{t("page.contact.title")}</h2>
            <p className="bv-type-body text-fg-muted">{t("page.contact.body")}</p>
            <Link
              href={`/${language}`}
              className="bv-type-label inline-flex min-h-12 items-center text-primary hover:underline"
            >
              {t("page.back")}
            </Link>
          </section>
        </article>
      </main>
    </>
  );
}
