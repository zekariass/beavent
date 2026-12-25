import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { calendarLanguage, eventStartText, pick, waitlistWhen } from "@beavent/venue";
import { heldUntilText } from "@/components/events/waitlist-time";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { signOutCustomer } from "@/lib/customer/actions";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { menuNames } from "@/lib/venue";
import { BookingRows } from "@/components/vendors/BookingRows";
import { readBookings } from "@/lib/vendors/data";
import { isUpcomingBooking } from "@beavent/venue/vendors";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const UPCOMING = new Set(["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ARRIVED", "IN_PROGRESS"]);

/** Upcoming (active and not yet over, soonest first) or past (everything else, newest first), as of now. */
function split(all: Schemas["MyAppointment"][], past: boolean): Schemas["MyAppointment"][] {
  const now = Date.now();
  return all
    .filter((a) => (UPCOMING.has(a.status) && new Date(a.end).getTime() > now) !== past)
    .sort((a, b) => (past ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
}

/** Bookings (C-4) on the web: upcoming and past appointments, grouped by day, each opening its detail (S-11). */
export default async function BookingsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/account/bookings">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const past = (await searchParams).tab === "past";
  const api = await customerApi(language);
  const result = api ? await api.GET("/v1/me/appointments") : null;
  const signedIn = result?.data != null;

  const shown = split(result?.data?.items ?? [], past);
  const waitlists =
    signedIn && !past && api ? ((await api.GET("/v1/me/waitlist")).data?.items ?? []) : [];
  // Places on events' waitlists (active, and those that ended lately) and "Remind me" not yet sent.
  const eventWaitlists =
    signedIn && !past && api
      ? ((await api.GET("/v1/me/event-waitlist")).data?.items ?? []).filter(
          (w) => w.status === "WAITING" || w.status === "OFFERED",
        )
      : [];
  const reminders =
    signedIn && !past && api
      ? ((await api.GET("/v1/me/event-reminders")).data?.items ?? []).filter(
          (r) => r.status === "ACTIVE",
        )
      : [];
  // Event-service bookings sit beside the appointments; a failure to read them leaves the rest of the page alone.
  const vendorBookings =
    signedIn && api
      ? await readBookings(api)
          .then((all) =>
            all
              .filter((b) => isUpcomingBooking(b, Date.now()) !== past)
              .sort((a, b) =>
                past ? b.eventOn.localeCompare(a.eventOn) : a.eventOn.localeCompare(b.eventOn),
              ),
          )
          .catch(() => [])
      : [];
  const names = await menuNames(
    shown.flatMap((a) => (a.place ? [a.place] : [])),
    language,
  );

  // Days are grouped by the date in the reader's first calendar and named in both (DD7).
  const days = new Map<string, { secondary: string; items: Schemas["MyAppointment"][] }>();
  for (const a of shown) {
    const prefs = defaultDisplayPreferences(calendarLanguage(language), a.timezone);
    const date = formatDualDate(a.start, prefs, { weekday: true });
    const group = days.get(date.primary) ?? { secondary: date.secondary, items: [] };
    group.items.push(a);
    days.set(date.primary, group);
  }
  const tab = (active: boolean) =>
    `bv-type-label inline-flex min-h-12 items-center justify-center rounded-full border px-4 focus-visible:outline-2 focus-visible:outline-focus ${
      active
        ? "border-primary bg-primary-subtle text-fg"
        : "border-border-strong bg-surface-raised text-fg hover:border-primary"
    }`;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/bookings" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 py-6">
        {signedIn ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="bv-display-m">{t("nav.bookings")}</h1>
            <nav className="flex flex-wrap gap-x-4">
              <Link
                href={`/${language}/account/tickets`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("events.tickets.title")}
              </Link>
              <Link
                href={`/${language}/account/event-services`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("eventServices.entry.title")}
              </Link>
              <Link
                href={`/${language}/account/notifications`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("notifications.title")}
              </Link>
              <Link
                href={`/${language}/account/reviews`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("reviews.page.title")}
              </Link>
              <Link
                href={`/${language}/account/gift-cards`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("giftcards.title")}
              </Link>
              <Link
                href={`/${language}/account/security`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("account.security.title")}
              </Link>
              <Link
                href={`/${language}/account/data`}
                className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("yourData.title")}
              </Link>
            </nav>
          </div>
        ) : null}
        {!signedIn ? (
          <section className="mx-auto flex w-full max-w-md flex-col gap-5 py-8">
            <h2 className="bv-display-m">{t("bookings.signedOut.title")}</h2>
            <p className="bv-type-body text-lg text-fg-muted">{t("bookings.signedOut.body")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : (
          <>
            <nav className="flex gap-2" aria-label={t("nav.bookings")}>
              <Link
                href={`/${language}/account/bookings`}
                aria-current={!past ? "page" : undefined}
                className={tab(!past)}
              >
                {t("account.bookings.upcoming")}
              </Link>
              <Link
                href={`/${language}/account/bookings?tab=past`}
                aria-current={past ? "page" : undefined}
                className={tab(past)}
              >
                {t("account.bookings.past")}
              </Link>
            </nav>
            {shown.length === 0 ? (
              <div className="flex flex-col gap-2">
                <p className="bv-type-title2 text-fg">
                  {past ? t("account.bookings.emptyPast") : t("account.bookings.emptyUpcoming")}
                </p>
                {!past ? (
                  <p className="bv-type-body text-fg-muted">{t("bookings.empty.body")}</p>
                ) : null}
              </div>
            ) : (
              [...days.entries()].map(([day, { secondary, items }]) => (
                <section key={day} className="flex flex-col gap-2">
                  <h2 className="bv-type-title2 text-fg">
                    {day}{" "}
                    <span className="bv-type-caption font-normal text-fg-muted">{secondary}</span>
                  </h2>
                  <ul className="divide-y divide-border border-y border-border">
                    {items.map((a) => {
                      const prefs = defaultDisplayPreferences(
                        calendarLanguage(language),
                        a.timezone,
                      );
                      const time = formatDualTime(a.start, prefs);
                      return (
                        <li key={a.id}>
                          <Link
                            href={`/${language}/account/bookings/${a.id}`}
                            className="flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus"
                          >
                            <span className="flex min-w-0 flex-col gap-1">
                              <span className="bv-type-body text-fg">
                                {a.items
                                  .map((i) => names.get(i.variantId)?.service ?? i.serviceName)
                                  .join(", ")}
                              </span>
                              <span className="bv-type-caption text-fg-muted">
                                {[
                                  a.place?.businessName,
                                  `${time.primary} (${time.secondary})`,
                                  a.status !== "CONFIRMED" ? t(`status.${a.status}`) : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-2 text-fg-muted">
                              {a.status === "PENDING_PAYMENT" ? (
                                <span className="bv-type-label text-primary">
                                  {t("bookings.payNow")}
                                </span>
                              ) : null}
                              <Icon name="chevronRight" size={18} />
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
            {vendorBookings.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title1 text-fg">{t("eventServices.bookings.title")}</h2>
                <BookingRows bookings={vendorBookings} language={language} />
              </section>
            ) : null}
            {waitlists.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title1 text-fg">{t("waitlist.section")}</h2>
                <ul className="divide-y divide-border border-y border-border">
                  {waitlists.map((w) => (
                    <li key={w.id}>
                      <Link
                        href={`/${language}/account/waitlist/${w.id}`}
                        className="flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="bv-type-body text-fg">
                            {[pick(w.serviceName, language), w.place?.businessName]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          <span className="bv-type-caption text-fg-muted">
                            {waitlistWhen(w.days, w.parts, language, t)} ·{" "}
                            <span className={w.offer ? "text-primary" : ""}>
                              {w.offer ? t("waitlist.offered") : t("waitlist.waiting")}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0 text-fg-muted">
                          <Icon name="chevronRight" size={18} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {eventWaitlists.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title1 text-fg">{t("event-waitlist.section")}</h2>
                <ul className="divide-y divide-border border-y border-border">
                  {eventWaitlists.map((w) => {
                    const zone = w.event.timezone ?? "Africa/Addis_Ababa";
                    const open = w.status === "OFFERED" && w.offer?.status === "OPEN";
                    return (
                      <li key={w.id}>
                        <Link
                          href={`/${language}/account/event-waitlist/${w.id}`}
                          className="flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus"
                        >
                          <span className="flex min-w-0 flex-col gap-1">
                            <span className="bv-type-body text-fg">{w.event.title}</span>
                            <span className="bv-type-caption text-fg-muted">
                              {[
                                w.event.startsAt
                                  ? eventStartText(w.event.startsAt, zone, language)
                                  : null,
                                t("event-waitlist.wanted", {
                                  count: open && w.offer ? w.offer.quantity : w.quantity,
                                  ticket: pick(w.ticketTypeName, language),
                                }),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            <span
                              className={`bv-type-caption ${open ? "text-primary" : "text-fg-muted"}`}
                            >
                              {open && w.offer
                                ? `${t("event-waitlist.status.OFFERED")} · ${t(
                                    "event-waitlist.offer.heldUntil",
                                    { time: heldUntilText(w.offer.expiresAt, zone, language) },
                                  )}`
                                : w.position
                                  ? t("event-waitlist.position", { position: w.position })
                                  : t("event-waitlist.status.WAITING")}
                            </span>
                          </span>
                          <span className="shrink-0 text-fg-muted">
                            <Icon name="chevronRight" size={18} />
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            {reminders.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title1 text-fg">{t("event-waitlist.reminders.section")}</h2>
                <ul className="divide-y divide-border border-y border-border">
                  {reminders.map((r) => (
                    <li key={r.id}>
                      <Link
                        href={`/${language}/e/${r.event.organizerSlug}/${r.event.eventSlug}`}
                        className="flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="bv-type-body text-fg">{r.event.title}</span>
                          <span className="bv-type-caption text-fg-muted">
                            {[r.event.organizerName, t("event-waitlist.reminders.item")].join(
                              " · ",
                            )}
                          </span>
                        </span>
                        <span className="shrink-0 text-fg-muted">
                          <Icon name="chevronRight" size={18} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <form action={signOutCustomer.bind(null, language)} className="pt-4">
              <button className="bv-type-label inline-flex min-h-12 items-center text-danger hover:underline focus-visible:outline-2 focus-visible:outline-focus">
                {t("account.signOut")}
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
