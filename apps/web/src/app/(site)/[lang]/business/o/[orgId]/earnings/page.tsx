import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { calendarLanguage, dualInline } from "@beavent/venue";
import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import {
  PageHeader,
  Section,
  StatusLabel,
  formatPrice,
  listClass,
  textButtonClass,
  type StatusTone,
} from "@/components/business/ui";

const PAGE = 20;
const KINDS = [
  "PAYMENT_CAPTURED",
  "FEES_ASSESSED",
  "PAYOUT_INITIATED",
  "PAYOUT_FAILED",
  "REFUND_INITIATED",
  "FEE_COLLECTED",
];

const payoutTone = (status: string): StatusTone =>
  status === "PAID"
    ? "success"
    : status === "FAILED" || status === "RETURNED"
      ? "danger"
      : status === "CANCELLED"
        ? "neutral"
        : "info";

/** What the business is owed, what is on its way, its payouts and its statement (plan 3.5). */
export default async function EarningsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/earnings">) {
  const { lang, orgId } = await params;
  const { cursor } = (await searchParams) as { cursor?: string };
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [earnings, statement] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/earnings", { params: { path: { orgId } } }),
    api.GET("/v1/orgs/{orgId}/statement", {
      params: { path: { orgId }, query: { cursor, limit: PAGE } },
    }),
  ]);
  const e = unwrap(earnings);
  const s = unwrap(statement);
  const base = `/${language}/business/o/${orgId}`;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), "Africa/Addis_Ababa");
  const date = (iso: string) => dualInline(formatDualDate(new Date(iso), prefs, { year: true }));
  const price = (minor: number) => formatPrice(minor, e.currency, language);
  const quiet =
    e.pendingMinor + e.availableMinor + e.onTheWayMinor + e.paidOutMinor === 0 &&
    e.payouts.length === 0 &&
    s.items.length === 0;
  const schedule = t(`earnings.schedule.${e.schedule}` as MessageKey, {
    day: e.weekday ? t(`portal.weekday.${e.weekday}` as MessageKey) : "",
  });
  const kindLabel = (kind: string) =>
    KINDS.includes(kind)
      ? t(`earnings.statement.${kind}` as MessageKey)
      : t("earnings.statement.other");
  const balances = [
    [t("earnings.balance.pending"), t("earnings.balance.pendingHint"), e.pendingMinor],
    [t("earnings.balance.available"), t("earnings.balance.availableHint"), e.availableMinor],
    [t("earnings.balance.onTheWay"), t("earnings.balance.onTheWayHint"), e.onTheWayMinor],
    [t("earnings.balance.paid"), undefined, e.paidOutMinor],
  ] as const;

  return (
    <>
      <PageHeader title={t("earnings.title")} subtitle={t("earnings.intro")} />

      {quiet ? (
        <p role="status" className="bv-type-body">
          {t("earnings.notReady")}{" "}
          <Link className={textButtonClass} href={`${base}/get-paid`}>
            {t("portal.nav.getPaid")}
          </Link>
        </p>
      ) : (
        <>
          <ul className="grid divide-y divide-border rounded-xl border border-border bg-surface-raised sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
            {balances.map(([label, hint, minor]) => (
              <li key={label} className="flex flex-col gap-1 px-6 py-6">
                <span className="bv-type-caption text-fg-muted">{label}</span>
                <span className="bv-type-title1 tabular-nums">{price(minor)}</span>
                {hint && <span className="bv-type-caption text-fg-muted">{hint}</span>}
              </li>
            ))}
          </ul>
          {e.feesOwedMinor > 0 ? (
            <p className="bv-type-body text-fg-muted">
              {t("earnings.balance.feesOwed")}: {price(e.feesOwedMinor)}
              <span className="bv-type-caption block">{t("earnings.balance.feesOwedHint")}</span>
            </p>
          ) : null}
          <p className="bv-type-body text-fg-muted">{schedule}</p>
        </>
      )}

      <Section title={t("earnings.payouts.title")}>
        {e.payouts.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("earnings.payouts.empty")}</p>
        ) : (
          <ul className={listClass}>
            {e.payouts.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 px-3 py-3">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="bv-type-body font-medium tabular-nums">
                    {price(p.amountMinor)}
                  </span>
                  <StatusLabel tone={payoutTone(p.status)}>
                    {t(`earnings.payout.${p.status}` as MessageKey)}
                  </StatusLabel>
                </div>
                <span className="bv-type-caption text-fg-muted">
                  {date(p.paidAt ?? p.createdAt)}
                  {p.institutionName ? ` ${p.institutionName} ${p.accountMasked ?? ""}` : ""}
                </span>
                {(p.status === "FAILED" || p.status === "RETURNED" || p.status === "CANCELLED") && (
                  <span className="bv-type-caption">
                    {p.failureMessage ? `${p.failureMessage} ` : ""}
                    {t("earnings.payout.failedHint")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("earnings.statement.title")}>
        {s.items.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("earnings.statement.empty")}</p>
        ) : (
          <ul className={listClass}>
            {s.items.map((line) => (
              <li
                key={line.transactionId}
                className="flex min-h-14 items-center justify-between gap-4 px-3 py-3"
              >
                <span className="flex flex-col">
                  <span className="bv-type-body">{kindLabel(line.kind)}</span>
                  <span className="bv-type-caption text-fg-muted">{date(line.occurredAt)}</span>
                </span>
                <span className="bv-type-body font-medium tabular-nums">
                  {line.amountMinor < 0 ? "−" : "+"}
                  {price(Math.abs(line.amountMinor))}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-4">
          {cursor && (
            <Link className={textButtonClass} href={`${base}/earnings`}>
              {t("earnings.statement.newest")}
            </Link>
          )}
          {s.page.nextCursor && (
            <Link className={textButtonClass} href={`${base}/earnings?cursor=${s.page.nextCursor}`}>
              {t("earnings.statement.older")}
            </Link>
          )}
        </div>
      </Section>
    </>
  );
}
