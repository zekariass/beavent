import Link from "next/link";
import { PageHeader, textButtonClass } from "@/components/business/ui";
import { areaOptions } from "@/lib/business/areas";
import { portalApi, unwrap } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { LocationForm } from "../LocationForm";

/** Add a second place (a branch, a studio). Opening hours start as Monday to Saturday. */
export default async function NewLocationPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/settings/locations/new">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [entities, areas] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/legal-entities", { params: { path: { orgId } } }).then(unwrap),
    areaOptions(language),
  ]);
  const entity = entities.items.find((e) => e.isDefault) ?? entities.items[0];
  return (
    <>
      <PageHeader
        back={
          <Link href={`/${language}/business/o/${orgId}/settings`} className={textButtonClass}>
            ‹ {t("settings.title")}
          </Link>
        }
        title={t("settings.loc.newTitle")}
        subtitle={t("settings.loc.newHint")}
      />
      {entity ? (
        <LocationForm
          language={language}
          orgId={orgId}
          legalEntityId={entity.id}
          areas={areas}
          initial={{
            name: "",
            adminAreaId: "",
            landmark: "",
            addressLine: "",
            latitude: "",
            longitude: "",
            phone: "",
            email: "",
            serviceMode: "ON_PREMISES",
            onlineBooking: true,
            closedOnPublicHolidays: true,
            hours: [1, 2, 3, 4, 5, 6].map((isoWeekday) => ({
              isoWeekday,
              opensAt: "08:00",
              closesAt: "20:00",
            })),
          }}
        />
      ) : (
        <p className="bv-type-body text-fg-muted">{t("settings.loc.noEntity")}</p>
      )}
    </>
  );
}
