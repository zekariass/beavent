import { localized } from "@beavent/i18n";
import type { Language } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import { tableHeadClass, tableWrapClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { whenText } from "../when";

type Overview = Schemas["EventWaitlistOverview"];

/**
 * The event's waitlist for the organizer (audit B7), read only, under the sales: who waits for which ticket on which
 * date, the tickets held in open offers and until when, how many asked to be told when sales open, and how many
 * orders came from it. Turning it off is in Settings (the rule is said there).
 */
export function WaitlistPanel({
  overview,
  language,
  zone,
}: {
  overview: Overview;
  language: Language;
  zone: string;
}) {
  const t = translator(language);
  const typeName = new Map(
    overview.types.map((x) => [x.ticketTypeId, localized(x.ticketTypeName, language)]),
  );
  return (
    <section aria-labelledby="waitlist-title" className="flex flex-col gap-3">
      <h2 id="waitlist-title" className="bv-type-title1">
        {t("event-waitlist.console.title")}
      </h2>
      <p className="bv-type-body max-w-prose text-fg-muted">
        {overview.enabled
          ? t("event-waitlist.console.intro", { minutes: overview.offerMinutes })
          : t("event-waitlist.console.off")}
      </p>
      {overview.types.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("event-waitlist.console.empty")}</p>
      ) : (
        <div className={`${tableWrapClass} overflow-x-auto`}>
          <table className="w-full min-w-136 text-start">
            <thead className={tableHeadClass}>
              <tr>
                <th className="px-4 py-3 text-start font-normal">
                  {t("event-waitlist.console.date")}
                </th>
                <th className="px-2 py-3 text-start font-normal">
                  {t("event-waitlist.console.ticket")}
                </th>
                <th className="px-2 py-3 text-start font-normal">
                  {t("event-waitlist.console.people")}
                </th>
                <th className="px-2 py-3 text-start font-normal">
                  {t("event-waitlist.console.tickets")}
                </th>
                <th className="px-4 py-3 text-start font-normal">
                  {t("event-waitlist.console.held")}
                </th>
              </tr>
            </thead>
            <tbody className="bv-type-body bv-numeric divide-y divide-border">
              {overview.types.map((x) => (
                <tr key={`${x.occurrenceId}:${x.ticketTypeId}`}>
                  <td className="px-4 py-3">
                    {whenText(x.startsAt, x.timezone || zone, language)}
                  </td>
                  <td className="bv-type-label-strong px-2 py-3">
                    {localized(x.ticketTypeName, language)}
                  </td>
                  <td className="px-2 py-3">{x.waitingPeople}</td>
                  <td className="px-2 py-3">{x.waitingTickets}</td>
                  <td className="px-4 py-3">{x.offeredTickets}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="bv-type-title2 pt-2">{t("event-waitlist.console.offers")}</h3>
      {overview.offers.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("event-waitlist.console.noOffers")}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {overview.offers.map((o) => (
            <li key={o.id} className="flex min-h-12 flex-col justify-center gap-0.5 py-3">
              <span className="bv-type-body">
                {typeName.get(o.ticketTypeId) ?? ""}
                {" · "}
                {t("event-waitlist.console.offerRow", {
                  count: o.quantity,
                  time: whenText(o.expiresAt, zone, language),
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="bv-type-body text-fg-muted">
        {t("event-waitlist.console.reminders", { count: overview.reminders })}
      </p>
      <p className="bv-type-body text-fg-muted">
        {t("event-waitlist.console.converted", { count: overview.converted })}
      </p>
    </section>
  );
}
