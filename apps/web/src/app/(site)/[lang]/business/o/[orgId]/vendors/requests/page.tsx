import Link from "next/link";
import { LEAD_TABS, leadTabCount, type LeadTab } from "@beavent/venue/vendors-console";
import { Blocked } from "@/components/vendors-console/Blocked";
import { LeadRow } from "@/components/vendors-console/Rows";
import { Tabs } from "@/components/vendors-console/Tabs";
import { Notice, PageHeader, listClass, secondaryButtonLargeClass } from "@/components/business/ui";
import { nowMs } from "@/lib/vendors-console/now";
import { portalApi } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";

const PAGE_SIZE = 20;

/**
 * Quote requests (Figma V-08): the inbox in four tabs (New, Quoted, Won, Lost; declined requests are under Lost), each
 * with its count. The tab and the page are in the address.
 */
export default async function RequestsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/requests">) {
  const { lang, orgId } = await params;
  const query = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const title = t("vendorConsole.requests.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "quotes")) return <Blocked language={language} title={title} />;
  const state: LeadTab = LEAD_TABS.find((tab) => tab === query.state) ?? "NEW";
  const cursor = typeof query.cursor === "string" ? query.cursor : undefined;
  const { data, response } = await (
    await portalApi(language)
  ).GET("/v1/orgs/{orgId}/quote-requests", {
    params: { path: { orgId }, query: { state, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) } },
  });
  if (!data) throw new Error(`HTTP ${response.status}`);
  const base = `/${language}/business/o/${orgId}/vendors/requests`;
  const now = nowMs();
  return (
    <>
      <PageHeader title={title} subtitle={t("vendorConsole.requests.caption")} />
      <Tabs
        label={title}
        tabs={LEAD_TABS.map((tab) => {
          const count = leadTabCount(data.counts, tab);
          const text = t(`vendorConsole.requests.tab.${tab}`);
          return {
            href: `${base}?state=${tab}`,
            text: tab === "NEW" && count > 0 ? `${text} (${count})` : text,
            current: tab === state,
          };
        })}
      />
      {data.items.length === 0 && !cursor ? (
        <div role="status" className="flex max-w-160 flex-col gap-2 py-6">
          <p className="bv-type-title2">{t(`vendorConsole.requests.empty.${state}`)}</p>
          <p className="bv-type-body text-fg-muted">
            {t(
              state === "NEW"
                ? "vendorConsole.requests.emptyNewBody"
                : `vendorConsole.requests.emptyBody.${state}`,
            )}
          </p>
        </div>
      ) : (
        <>
          <ul className={listClass}>
            {data.items.map((lead) => (
              <li key={lead.id}>
                <LeadRow language={language} orgId={orgId} lead={lead} now={now} />
              </li>
            ))}
          </ul>
          {data.items.length === 0 ? (
            <Notice>{t("vendorsConsole.requests.endOfList")}</Notice>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {cursor ? (
              <Link href={`${base}?state=${state}`} className={secondaryButtonLargeClass}>
                {t("vendorsConsole.requests.newest")}
              </Link>
            ) : null}
            {data.page.nextCursor ? (
              <Link
                href={`${base}?state=${state}&cursor=${encodeURIComponent(data.page.nextCursor)}`}
                className={secondaryButtonLargeClass}
              >
                {t("vendorsConsole.requests.older")}
              </Link>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}
