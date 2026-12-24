import Link from "next/link";
import { localized } from "@beavent/i18n";
import { PageHeader, textButtonClass } from "@/components/business/ui";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { AddPhotoForm, RemovePhotoForm } from "./GalleryForms";

export default async function GalleryPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/services/gallery">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const items = unwrap(
    await (await portalApi(language)).GET("/v1/orgs/{orgId}/gallery", { params: { path: { orgId } } }),
  ).items.toSorted((a, b) => a.sortOrder - b.sortOrder);
  const last = items.reduce((max, i) => Math.max(max, i.sortOrder), -1);
  return (
    <>
      <PageHeader
        back={
          <Link href={`/${language}/business/o/${orgId}/services`} className={textButtonClass}>
            ‹ {t("portal.menu.title")}
          </Link>
        }
        title={t("catalogue.gallery.title")}
        subtitle={t("catalogue.gallery.intro")}
      />
      {items.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("catalogue.gallery.none")}</p>
      ) : (
        <ul className="grid gap-x-6 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const alt = localized(item.altText, language);
            return (
              <li key={item.id} className="flex flex-col gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- the CDN image the files pipeline made */}
                <img
                  src={item.url}
                  alt={alt}
                  className="aspect-4/3 w-full rounded-lg bg-surface object-cover"
                />
                <p className={`bv-type-caption ${alt ? "text-fg" : "text-fg-muted"}`}>
                  {alt || t("catalogue.gallery.noAlt")}
                </p>
                <RemovePhotoForm language={language} orgId={orgId} itemId={item.id} />
              </li>
            );
          })}
        </ul>
      )}
      <AddPhotoForm language={language} orgId={orgId} sortOrder={last + 1} />
    </>
  );
}
