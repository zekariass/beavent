import Link from "next/link";
import {
  PageHeader,
  Section,
  StatusLabel,
  listClass,
  rowLinkClass,
  secondaryButtonLargeClass,
  Chevron,
} from "@/components/business/ui";
import type { Language } from "@beavent/i18n";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { CoverForm } from "./CoverForm";
import { OrganizationForm } from "./OrganizationForm";
import { WhatYouDoForm, type Does } from "./WhatYouDoForm";

/** The parts the owner chooses between (the same three as at sign-up); anything else staff switched on is kept as it is. */
const CHOOSABLE: readonly Does[] = ["APPOINTMENTS", "EVENTS", "VENDOR"];
/** The permission the API asks for when it changes the organization, its places and what it does. */
const MANAGE_SETTINGS = "org.settings.manage";

/** What the business does: a form for those who may change it, the plain list for everyone else. */
function WhatYouDoSection({
  language,
  orgId,
  does,
  canManage,
}: {
  language: Language;
  orgId: string;
  does: readonly Does[];
  canManage: boolean;
}) {
  const t = translator(language);
  if (canManage) return <WhatYouDoForm language={language} orgId={orgId} current={does} />;
  const options = [
    ["APPOINTMENTS", t("portal.onboarding.does.appointments")],
    ["EVENTS", t("portal.onboarding.does.events")],
    ["VENDOR", t("portal.onboarding.does.vendor")],
  ] as const;
  return (
    <Section title={t("settings.does.title")}>
      <p className="bv-type-body text-fg-muted">{t("settings.does.readOnly")}</p>
      <ul className={listClass}>
        {options.map(([code, label]) => (
          <li key={code} className="flex min-h-14 items-center justify-between gap-4 px-3 py-3">
            <span className="bv-type-body">{label}</span>
            <StatusLabel tone={does.includes(code) ? "success" : "neutral"}>
              {does.includes(code) ? t("settings.does.on") : t("settings.does.off")}
            </StatusLabel>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Settings: the business's own details and picture, and its places (add one, change one). */
export default async function SettingsPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/settings">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [org, locations, me] = await Promise.all([
    api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }).then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
      .then(unwrap),
    api.GET("/v1/me").then(unwrap),
  ]);
  const canManage =
    me.memberships.find((m) => m.orgId === orgId)?.permissions.includes(MANAGE_SETTINGS) ?? false;
  const does = CHOOSABLE.filter((d) => org.capabilities.includes(d));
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
      <WhatYouDoSection language={language} orgId={orgId} does={does} canManage={canManage} />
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
        <Link href={`${base}/locations/new`} className={`${secondaryButtonLargeClass} self-start`}>
          {t("settings.loc.add")}
        </Link>
      </Section>
    </div>
  );
}
