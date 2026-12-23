import Link from "next/link";
import { WEEKDAYS, type CalendarLanguage } from "@beavent/calendar";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Empty, PageTitle, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { isoDurationText } from "@/lib/ops/format";
import { adminT, confirmText } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { ContactsForm } from "./ContactsForm";

const ALLOWED = ["admin.support", "admin.markets.manage"];
const MANAGE = "admin.markets.manage";
const DAY_CODES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

/**
 * Per market, what people see when they ask for help (A-21; market managers change it with a fresh code), then the
 * platform's support hours, response targets and pilot pace (read only: they change in configuration).
 */
export default async function SupportSettingsPage({
  searchParams,
}: PageProps<"/ops-console/support-settings">) {
  const { market: chosen } = (await searchParams) as { market?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!ALLOWED.some((p) => me.permissions.includes(p))) {
    return (
      <>
        <PageTitle title={t("admin.support.title")} />
        <Empty>{t("admin.noAccess", { permission: ALLOWED.join(" / ") })}</Empty>
      </>
    );
  }
  const s = unwrap(await api.GET("/v1/admin/support-settings"));
  const weekdays = WEEKDAYS[language as CalendarLanguage];
  // "MON-SAT" or "MON,WED" in the reader's language; anything unknown is shown as configured.
  const dayName = (code: string) => {
    const index = DAY_CODES.indexOf(code.trim().slice(0, 3).toUpperCase());
    return index >= 0 ? (weekdays[index] ?? code) : code;
  };
  const days = s.hours.normalDays
    .split(/([-,])/)
    .map((part) => (part === "-" ? " – " : part === "," ? ", " : dayName(part)))
    .join("");
  const weeklyDay = dayName(s.weeklyReviewDay);
  const rows: { label: string; value: string }[][] = [
    [
      { label: t("admin.support.contact"), value: s.contact || t("admin.support.notSet") },
      { label: t("admin.support.timezone"), value: s.timezone },
    ],
    [
      { label: t("admin.support.hoursNormal"), value: `${s.hours.normal} (${days})` },
      { label: t("admin.support.hoursEventDay"), value: s.hours.eventDay },
    ],
    [
      { label: t("admin.support.sev1"), value: isoDurationText(s.firstResponse.sev1, t) },
      { label: t("admin.support.sev2"), value: isoDurationText(s.firstResponse.sev2, t) },
      {
        label: t("admin.support.sev2EventDay"),
        value: isoDurationText(s.firstResponse.sev2EventDay, t),
      },
      { label: t("admin.support.sev3"), value: isoDurationText(s.firstResponse.sev3, t) },
    ],
    [
      { label: t("admin.support.reviewDay"), value: weeklyDay },
      {
        label: t("admin.support.paceBusinesses"),
        value: String(s.pilotPace.businessesPerWeek),
      },
      {
        label: t("admin.support.paceOrganizers"),
        value: String(s.pilotPace.organizersPerWeek),
      },
      { label: t("admin.support.paceWeeks"), value: String(s.pilotPace.pilotMinWeeks) },
    ],
  ];
  const groups = [
    t("admin.support.groupContact"),
    t("admin.support.groupHours"),
    t("admin.support.groupResponse"),
    t("admin.support.groupPace"),
  ];
  // Market contacts: for staff who manage markets (the market list needs that permission).
  const canManage = me.permissions.includes(MANAGE);
  const markets = canManage ? unwrap(await api.GET("/v1/admin/markets")).items : [];
  const market = markets.find((m) => m.code === chosen) ?? markets[0];
  const [contacts, stepUp] = market
    ? await Promise.all([
        api.GET("/v1/admin/markets/{marketId}/support-contacts", {
          params: { path: { marketId: market.id } },
        }),
        hasStepUp(),
      ])
    : [null, false];
  const c = contacts ? unwrap(contacts) : null;
  return (
    <>
      <PageTitle title={t("admin.support.title")} subtitle={t("admin.support.subtitle")} />
      {market && c && (
        <section aria-labelledby="contacts" className="mb-10 flex max-w-2xl flex-col gap-3">
          <h2 id="contacts" className="bv-type-title2">
            {t("admin.support.contacts.title")}
          </h2>
          <p className="bv-type-body text-fg-muted">{t("admin.support.contacts.subtitle")}</p>
          {markets.length > 1 && (
            <nav aria-label={t("admin.support.contacts.market")} className="flex flex-wrap gap-2">
              {markets.map((m) => (
                <Link
                  key={m.id}
                  href={withParams(adminPath("/support-settings"), { market: m.code })}
                  aria-current={m.id === market.id ? "page" : undefined}
                  className={`bv-type-label inline-flex min-h-12 items-center rounded-lg px-3 ${
                    m.id === market.id ? "bg-primary-subtle font-medium" : "hover:bg-surface"
                  }`}
                >
                  {m.name}
                </Link>
              ))}
            </nav>
          )}
          {!stepUp ? (
            <ConfirmPanel what="" text={confirmText(t, t("admin.support.contacts.stepUpWhat"))} />
          ) : (
            <ContactsForm
              key={market.id}
              marketId={market.id}
              values={{
                phone: c.phone,
                email: c.email,
                hours: c.hours,
                days: c.days,
                escalation: c.escalation,
                messageEn: c.outOfHoursMessage?.en,
                messageAm: c.outOfHoursMessage?.am,
              }}
              labels={{
                phone: t("admin.support.contacts.phone"),
                phoneHint: t("admin.support.contacts.phoneHint"),
                email: t("admin.support.contacts.email"),
                hours: t("admin.support.contacts.hours"),
                hoursHint: t("admin.support.contacts.hoursHint", { hours: c.defaults.hours }),
                days: t("admin.support.contacts.days"),
                daysHint: t("admin.support.contacts.daysHint", { days: c.defaults.days }),
                escalation: t("admin.support.contacts.escalation"),
                messageEn: t("admin.support.contacts.messageEn"),
                messageAm: t("admin.support.contacts.messageAm"),
                reason: t("admin.person.reason"),
                reasonHint: t("admin.person.reasonHint"),
                save: t("admin.support.contacts.save"),
                saved: t("admin.support.contacts.saved"),
              }}
            />
          )}
        </section>
      )}
      {market && c && <h2 className="bv-type-title2 mb-3">{t("admin.support.platformTitle")}</h2>}
      <p className="mb-8 max-w-2xl rounded-lg bg-info-subtle p-4 bv-type-body">
        {t("admin.support.readOnly")}
      </p>
      <div className="flex max-w-2xl flex-col gap-8">
        {rows.map((group, i) => (
          <section key={groups[i]} aria-labelledby={`group-${i}`}>
            <h2 id={`group-${i}`} className="bv-type-title2 mb-2">
              {groups[i]}
            </h2>
            <dl className="divide-y divide-border border-y border-border bv-type-body">
              {group.map((r) => (
                <div key={r.label} className="grid gap-1 py-3 sm:grid-cols-[2fr_3fr] sm:gap-4">
                  <dt className="text-fg-muted">{r.label}</dt>
                  <dd className="bv-numeric">{r.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </>
  );
}
