import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { CampaignForm } from "../CampaignForm";

/** A new campaign: who gets it, where the link opens, and what it says. */
export default async function NewCampaignPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing/new">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [locations, segments] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/marketing/segments", { params: { path: { orgId } } }).then(unwrap),
  ]);
  const places = locations.items.map((l) => ({ id: l.id, name: l.name }));
  return (
    <>
      <h1 className="bv-type-display text-balance">{t("portal.marketing.new")}</h1>
      <CampaignForm
        language={language}
        orgId={orgId}
        campaignId={null}
        places={places}
        segments={segments.items.map((s) => ({ id: s.id, name: s.name }))}
      />
    </>
  );
}
