import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import {
  BOOKING_TONE,
  canCancel,
  canPayRest,
  cancellationSentence,
  dualDayLine,
  money,
  quoteRequestsPath,
  refundSentence,
  shortDay,
  stillToPayMinor,
  vendorPath,
} from "@beavent/venue/vendors";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { Notice, StatusChip } from "@/components/events/ui";
import { ReviewForm } from "@/components/reviews/ReviewForm";
import {
  CancelVendorBooking,
  PayDeposit,
  RestPaymentLink,
} from "@/components/vendors/BookingActions";
import { ListFailed } from "@/components/vendors/ListFailed";
import { routeLanguage, translator } from "@/lib/i18n";
import { loadVendor, readBooking, withCustomer } from "@/lib/vendors/data";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The time of this request: the page is rendered once per request on the server. */
const requestTime = () => Date.now();

/**
 * An event-service booking: status and payment, what was booked and when, the money (total, paid, still to pay and by
 * when), and what can be done now. Cancel says what comes back first; after the event day, a review.
 */
export default async function VendorBookingPage({
  params,
}: PageProps<"/[lang]/account/vendor-bookings/[bookingId]">) {
  await connection();
  const { lang, bookingId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const read = await withCustomer(language, (api) => readBooking(api, bookingId));
  if (read.signedIn && "error" in read && read.error === 404) notFound();
  const path = `/account/vendor-bookings/${bookingId}`;

  if (!read.signedIn)
    return (
      <Shell language={language} path={path}>
        <section className="mx-auto flex w-full max-w-md flex-col gap-5 py-8">
          <h1 className="bv-display-m">{t("vendorsWeb.signedOut.title")}</h1>
          <p className="bv-type-body text-lg text-fg-muted">
            {t("eventServices.booking.signedOut")}
          </p>
          <PhoneSignIn language={language} />
        </section>
      </Shell>
    );
  if ("error" in read)
    return (
      <Shell language={language} path={path}>
        <ListFailed language={language} message={t("eventServices.booking.error")} />
      </Shell>
    );

  const b = read.value;
  const now = requestTime();
  // The vendor's page and number; a vendor that is no longer listed has neither.
  const vendor = await loadVendor(language, b.vendorId).catch(() => null);
  const category = vendor?.categories[0];
  const name = b.vendorName ?? "";
  const rest = stillToPayMinor(b);
  const settled = b.balanceSettled
    ? t(
        b.balanceSettled === "ONLINE"
          ? "eventServices.booking.restPaid"
          : b.balanceSettled === "DIRECT"
            ? "eventServices.booking.restDirect"
            : "eventServices.booking.restPresumed",
      )
    : null;
  const refund = refundSentence(b.refund, language, t);
  const tone = BOOKING_TONE[b.status];
  const facts: [string, string][] = [
    [t("eventServices.booking.total"), money(b.total, language)],
    [t("eventServices.booking.deposit"), money(b.deposit, language)],
    [t("eventServices.booking.paid"), money(b.paid, language)],
    ...(rest > 0
      ? ([
          [
            t("eventServices.booking.rest", { date: shortDay(b.balanceDueOn, language) }),
            money({ amountMinor: rest, currency: b.total.currency }, language),
          ],
        ] as [string, string][])
      : []),
  ];

  return (
    <Shell language={language} path={path}>
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-2">
          {tone === "success" ? (
            <p className="bv-type-label text-success">
              {t(`eventServices.booking.status.${b.status}`)}
            </p>
          ) : (
            <span className="self-start">
              <StatusChip tone={tone === "danger" || tone === "warning" ? tone : "neutral"}>
                {t(`eventServices.booking.status.${b.status}`)}
              </StatusChip>
            </span>
          )}
          <h1 className="bv-display-m">
            {vendor && category ? (
              <Link
                href={vendorPath(language, category.code, vendor)}
                className="hover:text-primary focus-visible:outline-2 focus-visible:outline-focus"
              >
                {name}
              </Link>
            ) : (
              name
            )}
          </h1>
          <p className="bv-type-body-strong text-fg">{b.description}</p>
          <p className="bv-type-body text-fg-muted">{dualDayLine(b.eventOn, language)}</p>
          {b.place || b.guests ? (
            <p className="bv-type-caption text-fg-muted">
              {[b.place, b.guests ? t("eventServices.booking.guests", { count: b.guests }) : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
        </section>

        {b.status === "CANCELLED" ? (
          <Notice tone="info">
            <span>
              {b.cancelledBy === "VENDOR"
                ? t("eventServices.booking.cancelledByVendor")
                : b.cancelledBy === "CUSTOMER"
                  ? t("eventServices.booking.cancelledByYou")
                  : t("eventServices.booking.cancelledBySystem")}
            </span>
            {refund ? <span>{refund}</span> : null}
          </Notice>
        ) : null}
        {b.status === "EXPIRED" || (b.status === "HELD" && b.paymentState === "EXPIRED") ? (
          <Notice tone="warning">
            <span>{t("eventServices.booking.expiredBody")}</span>
            <Link
              href={quoteRequestsPath(language, b.requestId)}
              className="bv-type-label inline-flex min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t("eventServices.booking.seeQuotes")}
            </Link>
          </Notice>
        ) : null}
        {b.status === "HELD" && b.paymentState !== "EXPIRED" ? (
          <section className="flex flex-col gap-3">
            <Notice tone="info">{t("vendorsWeb.booking.paying")}</Notice>
            <PayDeposit language={language} booking={b} />
          </section>
        ) : null}

        <dl className="divide-y divide-border border-y border-border">
          {facts.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 py-2">
              <dt className="bv-type-body text-fg-muted">{label}</dt>
              <dd className="bv-type-body-strong shrink-0 text-end text-fg">{value}</dd>
            </div>
          ))}
        </dl>
        {settled ? <p className="bv-type-caption text-fg-muted">{settled}</p> : null}
        {b.status === "CONFIRMED" || b.status === "HELD" ? (
          <p className="bv-type-caption text-fg-muted">
            {cancellationSentence(b.freeCancelOn, b.timezone, now, language, t)}
          </p>
        ) : null}

        <div className="flex flex-col items-start gap-3">
          {canPayRest(b) ? <RestPaymentLink language={language} booking={b} /> : null}
          {vendor?.phone && b.status !== "EXPIRED" && b.status !== "CANCELLED" ? (
            <a
              href={`tel:${vendor.phone}`}
              className="bv-type-label inline-flex min-h-12 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
            >
              <Icon name="phone" size={18} />
              {t("eventServices.booking.call", { name })}
            </a>
          ) : null}
          {canCancel(b, now) ? (
            <CancelVendorBooking language={language} booking={b} now={now} />
          ) : null}
        </div>

        {b.reviewable ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title1 text-fg">
              {t("eventServices.booking.review.title", { name })}
            </h2>
            <ReviewForm language={language} vendorBookingId={b.id} />
          </section>
        ) : null}
      </div>
    </Shell>
  );
}

function Shell({
  language,
  path,
  children,
}: {
  language: "am" | "en";
  path: string;
  children: React.ReactNode;
}) {
  const t = translator(language);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={path} />
      <main className="bv-column flex max-w-4xl flex-1 flex-col gap-6 py-6">
        <Link
          href={`/${language}/account/event-services`}
          className="bv-type-label inline-flex min-h-12 items-center gap-1 self-start text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="chevronLeft" size={18} />
          {t("vendorsWeb.back")}
        </Link>
        {children}
      </main>
    </div>
  );
}
