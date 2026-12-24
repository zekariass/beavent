import Link from "next/link";
import {
  PageHeader,
  Section,
  StatusLabel,
  buttonClass,
  listClass,
  rowLinkClass,
  Chevron,
} from "@/components/business/ui";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { CoverForm } from "./CoverForm";
import { OrganizationForm } from "./OrganizationForm";

/** Settings: the business's own details and picture, and its places (add one, change one). */
export default async function SettingsPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/settings">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [org, locations] = await Promise.all([
    api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }).then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
      .then(unwrap),
  ]);
  const cover = org.coverFileId
    ? (
        await api.GET("/v1/orgs/{orgId}/files/{fileId}", {
          params: { path: { orgId, fileId: org.coverFileId } },
        })
      ).data
    : undefined;
  const base = `/${language}/business/o/${orgId}/settings`;
  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />
      <OrganizationForm
        language={language}
        orgId={orgId}
        initial={{
          displayName: org.displayName,
          descriptionAm: org.descriptionI18n?.am ?? "",
          descriptionEn: org.descriptionI18n?.en ?? "",
          contactEmail: org.contactEmail ?? "",
          contactPhone: org.contactPhone ?? "",
          websiteUrl: org.websiteUrl ?? "",
        }}
      />
      <CoverForm
        language={language}
        orgId={orgId}
        coverUrl={cover?.url}
        coverAltText={org.coverAltText}
        hasCover={Boolean(org.coverFileId)}
      />
      <Section title={t("settings.loc.title")}>
        <ul className={listClass}>
          {locations.items.map((l) => (
            <li key={l.id}>
              <Link href={`${base}/locations/${l.id}`} className={rowLinkClass}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="bv-type-body font-semibold">{l.name}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {l.address.landmark ?? l.address.addressLine ?? ""}
                  </span>
                </span>
                {l.status !== "ACTIVE" ? (
                  <StatusLabel tone="neutral">{t(`settings.loc.status.${l.status}`)}</StatusLabel>
                ) : null}
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
        <Link href={`${base}/locations/new`} className={`${buttonClass} self-start`}>
          {t("settings.loc.add")}
        </Link>
      </Section>
    </div>
  );
}
