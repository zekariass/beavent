import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { SegmentForm } from "../SegmentForm";

/** A new segment: its name and rules; the count appears once it is saved. */
export default async function NewSegmentPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing/segments/new">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [tags, locations] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/customer-tags", { params: { path: { orgId } } }).then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 1 } } })
      .then(unwrap),
  ]);
  const place = locations.items[0];
  return (
    <>
      <Link
        href={`/${language}/business/o/${orgId}/marketing/segments`}
        className="bv-type-label text-fg-muted hover:text-fg"
      >
        {t("portal.marketing.segments")}
      </Link>
      <h1 className="bv-type-display text-balance">{t("portal.marketing.segments.new")}</h1>
      <SegmentForm
        language={language}
        orgId={orgId}
        segmentId={null}
        name=""
        rules={{}}
        tags={tags.items.map((x) => ({ id: x.id, name: x.name }))}
        currency={place?.currency ?? "ETB"}
        timeZone={place?.timezone ?? "Africa/Addis_Ababa"}
      />
    </>
  );
}
