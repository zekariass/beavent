import { localized } from "@beavent/i18n";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, publicApi, unwrap } from "@/lib/business/session";
import { OnboardingForm, type Option } from "./OnboardingForm";

export default async function OnboardingPage({ params }: PageProps<"/[lang]/business/onboarding">) {
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  await portalApi(language); // signed in only
  const ref = publicApi(language);
  const categories = unwrap(
    await ref.GET("/v1/ref/categories", { params: { query: { kind: "BUSINESS" } } }),
  );
  const regions = unwrap(
    await ref.GET("/v1/ref/admin-areas", { params: { query: { countryCode: "ET" } } }),
  );
  // Addis Ababa's sub-cities first (the pilot city), then the other regions.
  const addis = regions.items.find((r) => r.path === "ET.AA");
  const subCities = addis
    ? unwrap(
        await ref.GET("/v1/ref/admin-areas", {
          params: { query: { countryCode: "ET", parentId: addis.id } },
        }),
      ).items
    : [];
  // An organizer and an event-services business have a category of their own; the rest choose theirs.
  const own = (code: string) => categories.items.find((c) => c.code === code)?.id ?? "";
  const name = (a: { name: string; nameI18n?: Record<string, string> }) =>
    localized(a.nameI18n, language) || a.name;
  const areas: Option[] = [
    ...subCities.map((a) => ({ id: a.id, label: `${name(a)} — ${addis ? name(addis) : ""}` })),
    ...regions.items.filter((r) => r.path !== "ET.AA").map((r) => ({ id: r.id, label: name(r) })),
  ];
  return (
    <main className="mx-auto flex w-full max-w-160 flex-1 flex-col gap-8 px-6 py-12">
      <h1 className="bv-type-display text-balance">{t("portal.onboarding.title")}</h1>
      <OnboardingForm
        language={language}
        categories={categories.items
          .filter((c) => c.code !== "EVENT_ORGANIZER" && c.code !== "EVENT_VENDOR")
          .map((c) => ({ id: c.id, label: localized(c.name, language) }))}
        organizerCategoryId={own("EVENT_ORGANIZER")}
        vendorCategoryId={own("EVENT_VENDOR")}
        areas={areas}
        labels={{
          doesTitle: t("portal.onboarding.does.title"),
          doesHint: t("portal.onboarding.does.hint"),
          appointments: t("portal.onboarding.does.appointments"),
          appointmentsHint: t("portal.onboarding.does.appointmentsHint"),
          events: t("portal.onboarding.does.events"),
          eventsHint: t("portal.onboarding.does.eventsHint"),
          vendor: t("portal.onboarding.does.vendor"),
          vendorHint: t("portal.onboarding.does.vendorHint"),
          doesRequired: t("portal.onboarding.does.required"),
          verifyNote: t("portal.onboarding.verifyNote"),
          nextTitle: t("portal.onboarding.next.title"),
          nextVendor: t("portal.onboarding.next.vendor"),
          nextOpen: t("portal.onboarding.next.open"),
          locationVendor: t("portal.onboarding.locationVendor"),
          business: t("portal.onboarding.business"),
          name: t("portal.onboarding.name"),
          category: t("portal.onboarding.category"),
          legal: t("portal.onboarding.legal"),
          registeredName: t("portal.onboarding.registeredName"),
          entityType: t("portal.onboarding.entityType"),
          taxRegime: t("portal.onboarding.taxRegime"),
          tin: t("portal.onboarding.tin"),
          vatNumber: t("portal.onboarding.vatNumber"),
          location: t("portal.onboarding.location"),
          locationName: t("portal.onboarding.locationName"),
          subCity: t("portal.onboarding.subCity"),
          landmark: t("portal.onboarding.landmark"),
          submit: t("portal.onboarding.submit"),
        }}
      />
    </main>
  );
}
