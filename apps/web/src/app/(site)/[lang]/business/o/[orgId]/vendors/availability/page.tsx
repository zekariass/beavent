import Link from "next/link";
import { defaultDisplayPreferences, WEEKDAYS } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import {
  monthGrid,
  monthOf,
  monthTitle,
  shiftMonth,
  todayIn,
  weekdayHeadings,
  type GridCell,
} from "@beavent/venue/vendors-console";
import { Blocked } from "@/components/vendors-console/Blocked";
import { CapacityForm } from "@/components/vendors-console/CapacityForm";
import { DayCell } from "@/components/vendors-console/DayCell";
import { dayTone } from "@/components/vendors-console/day-style";
import { Facts } from "@/components/vendors-console/Facts";
import { PageHeader, Section, secondaryButtonClass } from "@/components/business/ui";
import { portalApi } from "@/lib/business/session";
import { ZONE } from "@/lib/business/zone";
import { routeLanguage } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { vendorFormat } from "@/lib/vendors-console/format";
import { closeDay, openDay } from "../actions";

/**
 * Availability (Figma V-10): the month as a grid with booked, fully booked and closed days, a key under it and the month's
 * name in both calendars. Anyone with `vendor.quotes` sees it; with `vendor.manage` a day opens a dialog to close it (with
 * a note) or open it again, and "Events you can do on one day" can be changed.
 */
export default async function AvailabilityPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/availability">) {
  const { lang, orgId } = await params;
  const query = await searchParams;
  const language = routeLanguage(lang);
  const f = vendorFormat(language);
  const { t } = f;
  const title = t("vendorConsole.availability.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "quotes")) return <Blocked language={language} title={title} />;
  const today = todayIn(ZONE);
  const month =
    typeof query.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month)
      ? query.month
      : monthOf(today);
  const { data, response } = await (
    await portalApi(language)
  ).GET("/v1/orgs/{orgId}/vendor-availability", {
    params: { path: { orgId }, query: { month } },
  });
  if (!data) throw new Error(`HTTP ${response.status}`);
  const display = defaultDisplayPreferences(calendarLanguage(language), ZONE);
  const name = monthTitle(data.month, display);
  const weeks = monthGrid(data.month, data.days, today);
  const cells = weeks.flat().filter((c): c is GridCell => c !== null);
  const count = (kind: GridCell["kind"]) => cells.filter((c) => c.kind === kind).length;
  const base = `/${language}/business/o/${orgId}/vendors`;
  const kindText = (cell: GridCell): string =>
    cell.kind === "full"
      ? t("vendorConsole.availability.sheet.full", { count: cell.booked })
      : cell.kind === "booked"
        ? t("vendorConsole.availability.sheet.booked", {
            count: cell.booked,
            max: data.eventsPerDay,
          })
        : cell.kind === "closed"
          ? t("vendorConsole.availability.sheet.closed")
          : t("vendorConsole.availability.sheet.open");
  const names = WEEKDAYS[calendarLanguage(language)];
  const heads = weekdayHeadings(calendarLanguage(language));
  const listed = cells.filter((c) => c.kind !== "open");
  const key = (kind: GridCell["kind"], label: string, hint: string | null) => (
    <li className="flex items-center gap-3">
      <span
        aria-hidden
        className={`flex size-8 shrink-0 items-center justify-center rounded-md border ${dayTone(kind)}`}
      >
        {hint ? <span className="bv-type-caption tabular-nums">{hint}</span> : null}
        {kind === "closed" ? <span className="bv-type-caption line-through">1</span> : null}
      </span>
      <span className="bv-type-body text-fg-muted">{label}</span>
    </li>
  );
  return (
    <>
      <PageHeader title={title} subtitle={t("vendorConsole.hub.availabilityHint")} />
      <div className="flex max-w-160 flex-col gap-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="bv-type-title2" aria-live="polite">
            {name.primary} {"\u00B7"} <span className="text-fg-muted">{name.secondary}</span>
          </h2>
          <div className="flex gap-2">
            <Link
              href={`${base}/availability?month=${shiftMonth(data.month, -1)}`}
              className={secondaryButtonClass}
            >
              <span aria-hidden className="rtl:rotate-180">
                ‹
              </span>
              <span className="sr-only">{t("vendorConsole.availability.prev")}</span>
            </Link>
            <Link
              href={`${base}/availability?month=${shiftMonth(data.month, 1)}`}
              className={secondaryButtonClass}
            >
              <span aria-hidden className="rtl:rotate-180">
                ›
              </span>
              <span className="sr-only">{t("vendorConsole.availability.next")}</span>
            </Link>
          </div>
        </div>

        <table className="w-full table-fixed border-separate border-spacing-1">
          <thead>
            <tr>
              {heads.map((head, i) => (
                <th
                  key={i}
                  scope="col"
                  abbr={names[i]}
                  className="bv-type-caption pb-1 font-medium text-fg-muted"
                >
                  <span aria-hidden>{head}</span>
                  <span className="sr-only">{names[i]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, w) => (
              <tr key={w}>
                {week.map((cell, d) => (
                  <td key={d} className="p-0 align-top">
                    {cell ? (
                      <DayCell
                        language={language}
                        cell={cell}
                        canManage={access.rights.manage}
                        title={f.day(cell.date).primary}
                        secondTitle={f.day(cell.date).secondary}
                        sheet={kindText(cell)}
                        standNote={
                          cell.booked > 0 && cell.kind !== "closed" && access.rights.manage
                            ? t("vendorConsole.availability.sheet.standNote")
                            : null
                        }
                        label={`${f.day(cell.date).primary}, ${kindText(cell)}`}
                        close={closeDay.bind(null, language, orgId, cell.date)}
                        open={openDay.bind(null, language, orgId, cell.date)}
                      />
                    ) : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>

        <ul aria-label={t("vendorConsole.availability.key")} className="flex flex-col gap-2">
          {key(
            "booked",
            t("vendorConsole.availability.keyBooked", { count: count("booked") }),
            "1",
          )}
          {key("full", t("vendorConsole.availability.keyFull", { count: count("full") }), "1")}
          {key(
            "closed",
            t("vendorConsole.availability.keyClosed", { count: count("closed") }),
            null,
          )}
        </ul>

        {listed.length > 0 ? (
          <Section title={t("vendorsConsole.availability.listTitle")}>
            <Facts
              rows={listed.map((cell) => ({
                label: `${f.day(cell.date).primary} (${f.day(cell.date).secondary})`,
                hint: cell.kind === "closed" && cell.note ? cell.note : undefined,
                value: t(`vendorConsole.availability.day.${cell.kind}`, { count: cell.booked }),
              }))}
            />
          </Section>
        ) : null}

        <Section title={t("vendorConsole.availability.perDay")}>
          {access.rights.manage ? (
            <CapacityForm
              language={language}
              orgId={orgId}
              eventsPerDay={data.eventsPerDay}
              profileHref={`${base}/profile`}
            />
          ) : (
            <Facts
              rows={[
                {
                  label: t("vendorConsole.availability.perDayLabel"),
                  hint: t("vendorConsole.availability.perDayHelper", { count: data.eventsPerDay }),
                  value: String(data.eventsPerDay),
                  strong: true,
                },
              ]}
            />
          )}
        </Section>
      </div>
    </>
  );
}
