import Link from "next/link";
import { canQuote } from "@beavent/venue/vendors-console";
import { dualInline } from "@beavent/venue";
import { Blocked } from "@/components/vendors-console/Blocked";
import { QuoteForm } from "@/components/vendors-console/QuoteForm";
import { Notice, PageHeader, textButtonClass } from "@/components/business/ui";
import { portalApi } from "@/lib/business/session";
import { routeLanguage } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { vendorFormat } from "@/lib/vendors-console/format";

/**
 * Send a quote (Figma V-09). Packages and the business's usual terms need `vendor.manage` (docs/11 §7): a member with
 * only `vendor.quotes` writes a custom price (a backend gap recorded in the report).
 */
export default async function QuotePage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/requests/[leadId]/quote">) {
  const { lang, orgId, leadId } = await params;
  const language = routeLanguage(lang);
  const f = vendorFormat(language);
  const { t } = f;
  const title = t("vendorConsole.quote.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "quotes")) return <Blocked language={language} title={title} />;
  const api = await portalApi(language);
  const manage = access.rights.manage;
  const [lead, packages, profile] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/quote-requests/{leadId}", { params: { path: { orgId, leadId } } }),
    manage ? api.GET("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } } }) : null,
    manage ? api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } }) : null,
  ]);
  const base = `/${language}/business/o/${orgId}/vendors`;
  const back = (
    <Link href={`${base}/requests/${leadId}`} className={textButtonClass}>
      ‹ {t("vendorConsole.request.title")}
    </Link>
  );
  if (!lead.data) {
    if (lead.response.status !== 404) throw new Error(`HTTP ${lead.response.status}`);
    return (
      <>
        <PageHeader title={title} back={back} />
        <Notice tone="warning">{t("vendorsConsole.request.notFound")}</Notice>
      </>
    );
  }
  const found = lead.data;
  const summary = [
    found.customerName,
    f.eventType(found.eventType),
    dualInline(f.day(found.eventOn)),
    f.guests(found.guests),
    found.place,
  ].join(" \u00B7 ");
  return (
    <>
      <PageHeader title={title} subtitle={summary} back={back} />
      {found.notes ? (
        <p className="bv-type-body max-w-160 text-fg-muted">{`\u201C${found.notes}\u201D`}</p>
      ) : null}
      {canQuote(found) ? (
        <QuoteForm
          language={language}
          orgId={orgId}
          lead={found}
          manage={manage}
          packages={(packages?.data?.items ?? []).filter(
            (p) => p.status === "ACTIVE" && p.categoryCode === found.category.code,
          )}
          defaultDeposit={profile?.data?.depositPercent ?? null}
        />
      ) : (
        <Notice>{t("vendorConsole.quote.closed")}</Notice>
      )}
    </>
  );
}
