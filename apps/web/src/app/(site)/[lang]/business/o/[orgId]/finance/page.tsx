import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { calendarLanguage, dualInline, todayIn } from "@beavent/venue";
import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { DateInput } from "@/components/business/DateTimeInputs";
import { portalApi, unwrap } from "@/lib/business/session";
import {
  Section,
  buttonClass,
  formatPrice,
  inputBaseClass,
  listClass,
} from "@/components/business/ui";
import { ExportForm } from "./ExportForm";

const PRESETS = ["month", "last", "days30", "year"] as const;
type Preset = (typeof PRESETS)[number];

/** The business's days are Ethiopia's (the API counts in the same zone). */
const ZONE = "Africa/Addis_Ababa";

const isoDay = (d: Date) => todayIn(ZONE, d);

/** The first and last day of a preset period, as ISO dates. */
function range(preset: Preset, now = new Date()): { from: string; to: string } {
  const today = isoDay(now);
  const [y, m] = today.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  if (preset === "month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (preset === "last") {
    const first = new Date(Date.UTC(y, m - 2, 1));
    const last = new Date(Date.UTC(y, m - 1, 0));
    return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
  }
  if (preset === "days30") {
    const from = new Date(now.getTime() - 29 * 86_400_000);
    return { from: isoDay(from), to: today };
  }
  return { from: `${y}-01-01`, to: today };
}

/** What the business took, gave back, was charged and was paid, for a period (plan 5.5). */
export default async function FinancePage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/finance">) {
  const { lang, orgId } = await params;
  const query = (await searchParams) as { period?: string; from?: string; to?: string };
  const language = routeLanguage(lang);
  const t = translator(language);
  const preset = PRESETS.find((p) => p === query.period);
  const chosen =
    query.from && query.to ? { from: query.from, to: query.to } : range(preset ?? "month");
  const report = unwrap(
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/finance", { params: { path: { orgId }, query: chosen } }),
  );
  const base = `/${language}/business/o/${orgId}/finance`;
  const price = (minor: number) => formatPrice(minor, report.currency, language);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), ZONE);
  const day = (iso: string) =>
    dualInline(formatDualDate(new Date(`${iso}T12:00:00+03:00`), prefs, { year: true }));
  const takenAll = report.takenOnlineMinor + report.takenAtVenueMinor;
  const quiet =
    takenAll === 0 &&
    report.refundedMinor === 0 &&
    report.feesChargedMinor === 0 &&
    report.paidToYouMinor === 0 &&
    report.owedRefundsMinor + report.owedFeesMinor === 0;
  const known = ["CASH", "GIFT_CARD", "STORE_CREDIT", "PROVIDER_CHECKOUT"];
  const methodLabel = (method: string) =>
    t((known.includes(method) ? `finance.method.${method}` : "finance.method.other") as MessageKey);
  const rows = (items: readonly (readonly [string, number, string?])[]) => (
    <ul className={listClass}>
      {items.map(([label, minor, hint]) => (
        <li key={label} className="flex min-h-14 items-center justify-between gap-4 px-3 py-3">
          <span className="flex flex-col">
            <span className="bv-type-body">{label}</span>
            {hint && <span className="bv-type-caption text-fg-muted">{hint}</span>}
          </span>
          <span className="bv-type-body font-medium tabular-nums">{price(minor)}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <h1 className="bv-type-display text-balance">{t("finance.title")}</h1>
      <p className="bv-type-body max-w-2xl text-fg-muted">{t("finance.intro")}</p>

      <nav aria-label={t("finance.title")} className="flex flex-wrap gap-3">
        {PRESETS.map((p) => {
          const r = range(p);
          const on = r.from === chosen.from && r.to === chosen.to;
          return (
            <Link
              key={p}
              href={`${base}?period=${p}`}
              aria-current={on ? "true" : undefined}
              className={`bv-type-label inline-flex min-h-12 items-center rounded-lg border px-4 ${
                on
                  ? "border-primary bg-primary-subtle text-fg"
                  : "border-border-strong text-fg hover:bg-surface"
              }`}
            >
              {t(`finance.period.${p}` as MessageKey)}
            </Link>
          );
        })}
      </nav>
      <form action={base} className="flex flex-wrap items-start gap-3">
        <label className="flex max-w-60 flex-col gap-1">
          <span className="bv-type-label">{t("finance.from")}</span>
          <DateInput
            language={language}
            name="from"
            defaultValue={chosen.from}
            className={inputBaseClass}
          />
        </label>
        <label className="flex max-w-60 flex-col gap-1">
          <span className="bv-type-label">{t("finance.to")}</span>
          <DateInput
            language={language}
            name="to"
            defaultValue={chosen.to}
            className={inputBaseClass}
          />
        </label>
        <button className={buttonClass}>{t("finance.show")}</button>
      </form>
      <p className="bv-type-caption text-fg-muted">
        {day(report.from)} – {day(report.to)}
      </p>

      {quiet ? (
        <p role="status" className="bv-type-body">
          {t("finance.empty")}
        </p>
      ) : (
        <>
          <Section title={t("finance.sales")}>
            {rows([
              [t("finance.taken.online"), report.takenOnlineMinor],
              [t("finance.taken.venue"), report.takenAtVenueMinor],
            ])}
            {report.methods.length > 0 && (
              <ul className={listClass}>
                {report.methods.map((m) => (
                  <li
                    key={m.method}
                    className="flex min-h-12 items-center justify-between gap-4 px-3 py-2"
                  >
                    <span className="flex flex-col">
                      <span className="bv-type-body">{methodLabel(m.method)}</span>
                      <span className="bv-type-caption text-fg-muted">
                        {t("finance.method.count", { count: String(m.count) })}
                      </span>
                    </span>
                    <span className="bv-type-body tabular-nums">{price(m.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t("finance.refunds")}>
            {rows([
              [
                t("finance.refunds"),
                report.refundedMinor,
                t("finance.refunds.count", { count: String(report.refundsCount) }),
              ],
            ])}
          </Section>

          <Section title={t("finance.fees")}>
            {rows([
              [t("finance.fees.charged"), report.feesChargedMinor],
              [t("finance.fees.returned"), report.feesReturnedMinor],
              [t("finance.fees.net"), report.feesChargedMinor - report.feesReturnedMinor],
            ])}
          </Section>

          <Section title={t("finance.paid")}>
            {rows([
              [
                t("finance.paid.payouts"),
                report.paidToYouMinor,
                report.paidToYouCalculated ? t("finance.paid.calculated") : undefined,
              ],
            ])}
          </Section>

          {(report.owedRefundsMinor + report.owedFeesMinor > 0 || report.paidBackMinor > 0) && (
            <Section title={t("finance.owed")}>
              {rows([
                [t("finance.owed.refunds"), report.owedRefundsMinor],
                [t("finance.owed.fees"), report.owedFeesMinor],
                [t("finance.owed.paidBack"), report.paidBackMinor],
              ])}
              <p className="bv-type-caption text-fg-muted">{t("finance.owed.how")}</p>
            </Section>
          )}
        </>
      )}

      <ExportForm language={language} orgId={orgId} from={chosen.from} to={chosen.to} />
    </>
  );
}
