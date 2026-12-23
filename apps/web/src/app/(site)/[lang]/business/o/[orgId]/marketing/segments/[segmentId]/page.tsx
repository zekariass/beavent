import Link from "next/link";
import { notFound } from "next/navigation";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { SegmentForm } from "../SegmentForm";

/** A segment: its rules, who they select now, and delete (refused while a campaign or automation uses it). */
export default async function SegmentPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing/segments/[segmentId]">) {
  const { lang, orgId, segmentId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const { data: segment, response } = await api.GET(
    "/v1/orgs/{orgId}/marketing/segments/{segmentId}",
    { params: { path: { orgId, segmentId } } },
  );
  if (response.status === 404) notFound();
  if (!segment) unwrap({ data: segment, response });
  const s = segment!;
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
      <h1 className="bv-type-display text-balance">{s.name}</h1>
      <SegmentForm
        language={language}
        orgId={orgId}
        segmentId={s.id}
        name={s.name}
        rules={s.rules}
        lastCount={s.lastCount}
        tags={tags.items.map((x) => ({ id: x.id, name: x.name }))}
        currency={place?.currency ?? "ETB"}
        timeZone={place?.timezone ?? "Africa/Addis_Ababa"}
      />
    </>
  );
}
