import type { Language } from "@beavent/i18n";
import {
  groupQuotes,
  isUpcomingBooking,
  type QuoteRequest,
  type VendorBooking,
} from "@beavent/venue/vendors";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { BookingRows } from "@/components/vendors/BookingRows";
import { ListFailed } from "@/components/vendors/ListFailed";
import { EarlierRequests, RequestGroups } from "@/components/vendors/RequestGroups";
import { routeLanguage, translator } from "@/lib/i18n";
import { eventServicesPath } from "@beavent/venue/vendors";
import { readBookings, readRequests, withCustomer } from "@/lib/vendors/data";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The time of this request: the page is rendered once per request on the server. */
const requestTime = () => Date.now();

/**
 * Event services in the account: the quote requests still being decided with what every vendor answered (compare and
 * accept from there), earlier requests, and the event bookings, upcoming and past.
 */
export default async function EventServicesAccountPage({
  params,
}: PageProps<"/[lang]/account/event-services">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const read = await withCustomer(language, async (api) => {
    const [requests, bookings] = await Promise.all([readRequests(api), readBookings(api)]);
    return { requests, bookings };
  });
  const now = requestTime();

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/event-services" />
      <main className="bv-column flex max-w-4xl flex-1 flex-col gap-8 py-6">
        {!read.signedIn ? (
          <section className="mx-auto flex w-full max-w-md flex-col gap-5 py-8">
            <h1 className="bv-display-m">{t("vendorsWeb.signedOut.title")}</h1>
            <p className="bv-type-body text-lg text-fg-muted">{t("vendorsWeb.signedOut.body")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : "error" in read ? (
          <>
            <h1 className="bv-display-m">{t("vendorsWeb.account.title")}</h1>
            <ListFailed language={language} message={t("eventServices.quotes.error")} />
          </>
        ) : (
          <Content value={read.value} language={language} now={now} />
        )}
      </main>
    </div>
  );
}

function Content({
  value,
  language: lang,
  now: at,
}: {
  value: { requests: QuoteRequest[]; bookings: VendorBooking[] };
  language: Language;
  now: number;
}) {
  const t = translator(lang);
  const { groups, earlier } = groupQuotes(value.requests, at);
  const upcoming = value.bookings
    .filter((b) => isUpcomingBooking(b, at))
    .sort((a, b) => a.eventOn.localeCompare(b.eventOn));
  const past = value.bookings
    .filter((b) => !isUpcomingBooking(b, at))
    .sort((a, b) => b.eventOn.localeCompare(a.eventOn));
  const empty = groups.length === 0 && earlier.length === 0 && value.bookings.length === 0;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="bv-display-m">{t("vendorsWeb.account.title")}</h1>
        <Link
          href={`/${lang}/account/bookings`}
          className="bv-type-label inline-flex min-h-12 items-center gap-1 text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="chevronLeft" size={18} />
          {t("nav.bookings")}
        </Link>
      </div>
      {empty ? (
        <div className="flex flex-col items-start gap-3 py-4">
          <h2 className="bv-type-title1 text-fg">{t("eventServices.quotes.empty.title")}</h2>
          <p className="bv-type-body max-w-prose text-fg-muted">
            {t("eventServices.quotes.empty.body")}
          </p>
          <Link
            href={eventServicesPath(lang)}
            className="bv-type-label inline-flex min-h-12 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {t("eventServices.quotes.empty.action")}
          </Link>
        </div>
      ) : (
        <>
          {groups.length > 0 ? (
            <section className="flex flex-col gap-6">
              <h2 className="bv-type-title1 text-fg">{t("vendorsWeb.account.quotes")}</h2>
              <RequestGroups groups={groups} language={lang} />
            </section>
          ) : null}
          {value.bookings.length > 0 ? (
            <section className="flex flex-col gap-4">
              <h2 className="bv-type-title1 text-fg">{t("vendorsWeb.account.bookings")}</h2>
              {upcoming.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <h3 className="bv-type-title2 text-fg">{t("account.bookings.upcoming")}</h3>
                  <BookingRows bookings={upcoming} language={lang} />
                </div>
              ) : null}
              {past.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <h3 className="bv-type-title2 text-fg">{t("account.bookings.past")}</h3>
                  <BookingRows bookings={past} language={lang} />
                </div>
              ) : null}
            </section>
          ) : null}
          {earlier.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h2 className="bv-type-title2 text-fg">{t("eventServices.quotes.earlier")}</h2>
              <EarlierRequests requests={earlier} language={lang} />
            </section>
          ) : null}
          <Link
            href={eventServicesPath(lang)}
            className="bv-type-label inline-flex min-h-12 items-center self-start text-primary underline underline-offset-4 hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
          >
            {t("eventServices.quotes.empty.action")}
          </Link>
        </>
      )}
    </>
  );
}
