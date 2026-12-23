import { WEEKDAYS, type CalendarLanguage } from "@beavent/calendar";
import { Empty, PageTitle } from "@/components/ops/ui";
import { isoDurationText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";

const ALLOWED = ["admin.support", "admin.markets.manage"];
const DAY_CODES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

/** The configured support hours, response targets and pilot pace. Read only: they change in configuration. */
export default async function SupportSettingsPage() {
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
  return (
    <>
      <PageTitle title={t("admin.support.title")} subtitle={t("admin.support.subtitle")} />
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
