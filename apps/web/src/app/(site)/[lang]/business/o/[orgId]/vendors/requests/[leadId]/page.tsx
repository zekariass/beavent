import Link from "next/link";
import { canQuote, leadStatus, replyLabel } from "@beavent/venue/vendors-console";
import { dualInline } from "@beavent/venue";
import { DeclineDialog } from "@/components/vendors-console/DeclineDialog";
import { Blocked } from "@/components/vendors-console/Blocked";
import { Dual } from "@/components/vendors-console/Dual";
import { Facts } from "@/components/vendors-console/Facts";
import {
  Notice,
  PageHeader,
  Section,
  StatusLabel,
  buttonClass,
  textButtonClass,
} from "@/components/business/ui";
import { nowMs } from "@/lib/vendors-console/now";
import { portalApi } from "@/lib/business/session";
import { routeLanguage } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { vendorFormat } from "@/lib/vendors-console/format";
import { declineLead } from "../../actions";

/**
 * One quote request: who asked and for what, the notes, the quote already sent (if any), and the two answers: write a
 * quote or decline with a reason the customer is told. Opening it marks it seen (the API does that).
 */
export default async function RequestPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/requests/[leadId]">) {
  const { lang, orgId, leadId } = await params;
  const query = await searchParams;
  const language = routeLanguage(lang);
  const f = vendorFormat(language);
  const { t } = f;
  const title = t("vendorConsole.request.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "quotes")) return <Blocked language={language} title={title} />;
  const { data: lead, response } = await (
    await portalApi(language)
  ).GET("/v1/orgs/{orgId}/quote-requests/{leadId}", { params: { path: { orgId, leadId } } });
  if (!lead) {
    if (response.status === 404) {
      return (
        <>
          <PageHeader title={title} />
          <Notice tone="warning">{t("vendorsConsole.request.notFound")}</Notice>
        </>
      );
    }
    throw new Error(`HTTP ${response.status}`);
  }
  const base = `/${language}/business/o/${orgId}/vendors`;
  const status = leadStatus(lead);
  const reply = replyLabel(lead, nowMs());
  const quote = lead.quote;
  const open = canQuote(lead);
  return (
    <>
      <PageHeader
        back={
          <Link href={`${base}/requests`} className={textButtonClass}>
            ‹ {t("vendorConsole.requests.title")}
          </Link>
        }
        title={`${f.eventType(lead.eventType)} \u00B7 ${f.guests(lead.guests)}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StatusLabel tone={status.tone}>{t(status.key)}</StatusLabel>
            {reply ? (
              <StatusLabel tone={reply === "late" ? "danger" : "warning"}>
                {t(reply === "late" ? "vendorConsole.reply.late" : "vendorConsole.reply.today")}
              </StatusLabel>
            ) : null}
          </span>
        }
        action={
          open ? (
            <div className="flex flex-wrap gap-3">
              <DeclineDialog
                language={language}
                quoted={Boolean(quote)}
                run={declineLead.bind(null, language, orgId, lead.id)}
              />
              <Link href={`${base}/requests/${lead.id}/quote`} className={buttonClass}>
                {t(quote ? "vendorConsole.request.sendNew" : "vendorConsole.request.send")}
              </Link>
            </div>
          ) : null
        }
      />
      {query.sent ? <Notice tone="success">{t("vendorConsole.quote.sent")}</Notice> : null}
      {lead.status === "DECLINED" && lead.declineReason ? (
        <Notice>{t("vendorConsole.request.declined", { reason: lead.declineReason })}</Notice>
      ) : null}
      <div className="flex max-w-160 flex-col gap-8">
        <Section title={t("vendorConsole.request.details")}>
          <Facts
            rows={[
              {
                label: t("vendorConsole.request.customer"),
                value: lead.customerName,
                strong: true,
              },
              {
                label: t("vendorConsole.request.date"),
                value: <Dual value={f.day(lead.eventOn)} className="items-end" />,
              },
              {
                label: t("vendorConsole.request.place"),
                hint: lead.area,
                value: lead.place,
              },
              {
                label: t("vendorConsole.request.budget"),
                value: lead.budget ? f.money(lead.budget) : t("vendorConsole.noBudgetShort"),
                strong: Boolean(lead.budget),
              },
              {
                label: t("vendorConsole.request.asked"),
                value: <Dual value={f.at(lead.createdAt, lead.timezone)} className="items-end" />,
              },
              ...(lead.status === "NEW"
                ? [
                    {
                      label: t("vendorConsole.request.replyBy"),
                      value: (
                        <Dual value={f.at(lead.replyBy, lead.timezone)} className="items-end" />
                      ),
                    },
                  ]
                : []),
              ...(lead.otherVendors > 0
                ? [
                    {
                      label: t("vendorConsole.request.others", { count: lead.otherVendors }),
                      value: "",
                    },
                  ]
                : []),
            ]}
          />
        </Section>
        {lead.notes ? (
          <Section title={t("vendorConsole.request.notes")}>
            <blockquote className="bv-type-body border-s-2 border-border-strong ps-4">
              {lead.notes}
            </blockquote>
          </Section>
        ) : null}
        {quote ? (
          <Section title={t("vendorConsole.request.yourQuote")}>
            <Facts
              rows={[
                {
                  label: quote.description,
                  hint: t(`vendorConsole.quote.status.${quote.status}`),
                  value: `${f.money(quote.unitPrice)} ${f.perUnit(quote.pricing)}`,
                },
                {
                  label: t("vendorConsole.quote.total"),
                  value: f.money(quote.total),
                  strong: true,
                },
                {
                  label: t("vendorConsole.quote.deposit", { percent: quote.depositPercent }),
                  value: f.money(quote.deposit),
                },
                ...(quote.fee
                  ? [{ label: t("vendorConsole.quote.fee"), value: `\u2212 ${f.money(quote.fee)}` }]
                  : []),
                ...(quote.youGet
                  ? [{ label: t("vendorConsole.quote.youGet"), value: f.money(quote.youGet) }]
                  : []),
                {
                  label: t("vendorsConsole.quote.restDueRow"),
                  value: `${f.money(quote.balance)} \u00B7 ${dualInline(f.day(quote.balanceDueOn))}`,
                },
                {
                  label: t("vendorsConsole.quote.freeCancelRow"),
                  value: dualInline(f.day(quote.freeCancelOn)),
                },
              ]}
            />
            {quote.note ? (
              <p className="bv-type-body text-fg-muted">{`\u201C${quote.note}\u201D`}</p>
            ) : null}
          </Section>
        ) : null}
        {lead.booking ? (
          <Link
            href={`${base}/bookings/${lead.booking.id}`}
            className={`${textButtonClass} self-start`}
          >
            {t("vendorConsole.request.openBooking")} ›
          </Link>
        ) : null}
      </div>
    </>
  );
}
