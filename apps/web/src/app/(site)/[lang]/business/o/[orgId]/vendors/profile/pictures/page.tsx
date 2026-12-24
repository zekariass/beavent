import Link from "next/link";
import { localized } from "@beavent/i18n";
import { Blocked } from "@/components/vendors-console/Blocked";
import { PageHeader, Section, textButtonClass } from "@/components/business/ui";
import { portalApi, unwrap } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { CoverForm } from "../../../settings/CoverForm";
import { AddPhotoForm, RemovePhotoForm } from "../../../services/gallery/GalleryForms";

/**
 * The pictures customers see on the business's page: the cover and the gallery of past events, each with a description in
 * Amharic and English (for people who cannot see the picture). The same pictures, the same upload as in Settings and on a
 * salon's menu; the event-services business reaches them from here.
 */
export default async function VendorPicturesPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/profile/pictures">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const title = t("vendorsConsole.pictures.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "manage")) return <Blocked language={language} title={title} />;
  const api = await portalApi(language);
  const [org, gallery] = await Promise.all([
    api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/gallery", { params: { path: { orgId } } }).then(unwrap),
  ]);
  const cover = org.coverFileId
    ? (
        await api.GET("/v1/orgs/{orgId}/files/{fileId}", {
          params: { path: { orgId, fileId: org.coverFileId } },
        })
      ).data
    : undefined;
  const items = gallery.items.toSorted((a, b) => a.sortOrder - b.sortOrder);
  const last = items.reduce((max, i) => Math.max(max, i.sortOrder), -1);
  return (
    <>
      <PageHeader
        back={
          <Link
            href={`/${language}/business/o/${orgId}/vendors/profile`}
            className={textButtonClass}
          >
            ‹ {t("vendorConsole.profile.title")}
          </Link>
        }
        title={title}
        subtitle={t("vendorsConsole.pictures.intro")}
      />
      <div className="flex max-w-3xl flex-col gap-10">
        <CoverForm
          language={language}
          orgId={orgId}
          coverUrl={cover?.url}
          coverAltText={org.coverAltText}
          hasCover={Boolean(org.coverFileId)}
        />
        <Section title={t("catalogue.gallery.title")}>
          <p className="bv-type-body text-fg-muted">{t("catalogue.gallery.intro")}</p>
          {items.length === 0 ? (
            <p className="bv-type-body text-fg-muted">{t("catalogue.gallery.none")}</p>
          ) : (
            <ul className="grid gap-x-6 gap-y-8 sm:grid-cols-2">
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
        </Section>
      </div>
    </>
  );
}
