import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { formatDuration, localized } from "@beavent/i18n";
import { calendarLanguage, cancelNotice, price, refundNotice } from "@beavent/venue";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { AddToCalendar } from "@/components/AddToCalendar";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { menuNames } from "@/lib/venue";
import { MyReviewRow } from "@/components/reviews/MyReviewRow";
import { ReviewForm } from "@/components/reviews/ReviewForm";
import { AskForRefund } from "./AskForRefund";
import { CancelBooking } from "./CancelBooking";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const secondary =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus";
const primary =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-focus";

/** The time of this request: the page is rendered once per request on the server. */
const requestTime = () => Date.now();

/** Appointment detail (S-11): status, when and where, what and with whom, the terms, and what can be done now. */
export default async function AppointmentPage({
  params,
}: PageProps<"/[lang]/account/bookings/[appointmentId]">) {
  await connection();
  const { lang, appointmentId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await customerApi(language);
  if (!api) redirect(`/${language}/account/bookings`);
  const { data: a, response } = await api.GET("/v1/me/appointments/{appointmentId}", {
    params: { path: { appointmentId } },
  });
  if (response.status === 401) redirect(`/${language}/account/bookings`);
  if (!a) notFound();

  const prefs = defaultDisplayPreferences(calendarLanguage(language), a.timezone);
  const date = formatDualDate(a.start, prefs, { weekday: true });
  const time = formatDualTime(a.start, prefs);
  const minutes = Math.round((new Date(a.end).getTime() - new Date(a.start).getTime()) / 60000);
  const business = a.place?.businessName ?? "";
  const venueHref = a.place
    ? `/${language}/b/${a.place.businessSlug}/${a.place.locationSlug}`
    : null;
  const heldUntil = a.payment?.expiresAt ? formatDualTime(a.payment.expiresAt, prefs).primary : "";
  const banner =
    a.status === "PENDING_PAYMENT" && a.payment?.state !== "EXPIRED"
      ? t("appointment.payBanner", { time: heldUntil })
      : a.status === "REQUESTED"
        ? t("appointment.requested", { name: business })
        : a.status === "DECLINED"
          ? t("appointment.declined", { name: business })
          : a.status === "EXPIRED"
            ? t("appointment.expired")
            : a.status === "CANCELLED"
              ? t("appointment.cancelled")
              : null;
  const refundText = refundNotice(a, language, t);
  const names = await menuNames(a.place ? [a.place] : [], language);
  const finished = ["CANCELLED", "DECLINED", "EXPIRED", "COMPLETED", "NO_SHOW"].includes(a.status);
  const free = a.booking.policy.freeCancellationUntil;
  const freeStillOpen = Date.parse(free) > requestTime();
  const forms = finished
    ? []
    : ((
        await api.GET("/v1/me/appointments/{appointmentId}/forms", {
          params: { path: { appointmentId } },
        })
      ).data?.items ?? []);

  // Money back for what was paid online (plan 5.2): where a request stands, and the form while one can be made.
  const refundState =
    a.payment &&
    a.payment.paidMinor > 0 &&
    !["CANCELLED", "DECLINED", "EXPIRED", "NO_SHOW"].includes(a.status)
      ? ((
          await api.GET("/v1/me/appointments/{appointmentId}/refund-request", {
            params: { path: { appointmentId } },
          })
        ).data ?? null)
      : null;

  // A completed visit can be reviewed here: the form while it waits, the review afterwards.
  const reviews =
    a.status === "COMPLETED"
      ? ((await api.GET("/v1/me/reviews").catch(() => null))?.data ?? null)
      : null;
  const waiting = reviews?.pending.find((p) => p.appointmentId === a.id);
  const written = reviews?.reviews.find((r) => r.appointmentId === a.id);

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/account/bookings/${a.id}`} />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 py-6">
        <Link
          href={`/${language}/account/bookings`}
          className="bv-type-label inline-flex min-h-12 items-center gap-1 self-start text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="chevronLeft" size={18} />
          {t("nav.bookings")}
        </Link>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <div className="flex min-w-0 flex-col gap-6">
            <section className="flex flex-col gap-2">
              <p className="bv-type-label text-success">{t(`status.${a.status}`)}</p>
              <h1 className="bv-display-m">
                {date.primary}, {time.primary}
              </h1>
              <p className="bv-type-body text-fg-muted">
                {date.secondary} · {time.secondary} · {formatDuration(minutes, t)} ·{" "}
                {t("appointment.reference", { reference: a.reference })}
              </p>
            </section>
            {banner ? (
              <p
                role="status"
                className={`bv-type-body rounded-lg px-4 py-3 text-fg ${
                  a.status === "REQUESTED" || a.status === "PENDING_PAYMENT"
                    ? "bg-info-subtle"
                    : "bg-surface"
                }`}
              >
                {banner}
              </p>
            ) : null}
            <AddToCalendar
              language={language}
              calendarPath={a.calendarPath}
              entry={{
                title: [
                  business,
                  ...a.booking.items.map((i) => names.get(i.variantId)?.service ?? i.serviceName),
                ]
                  .filter(Boolean)
                  .join(" · "),
                start: a.start,
                end: a.end,
                where: [business, a.place?.landmark].filter(Boolean).join(", ") || undefined,
              }}
            />
            {refundText ? (
              <p role="status" className="bv-type-body text-fg">
                {refundText}
              </p>
            ) : null}
            {refundState && (refundState.canAsk || refundState.latest) ? (
              <AskForRefund
                language={language}
                appointmentId={a.id}
                business={business}
                state={refundState}
              />
            ) : null}
            {a.status === "PENDING_PAYMENT" && a.payment && a.payment.state !== "EXPIRED" ? (
              <Link
                href={`/${language}/account/bookings/${a.id}/payment?result=pending`}
                className={`${primary} self-stretch sm:self-start`}
              >
                {t("payment.payNow", {
                  amount: price(a.payment.dueNowMinor, a.payment.currency, language),
                })}
              </Link>
            ) : null}

            {waiting ? (
              <section className="flex flex-col gap-3">
                <h2 className="bv-type-title2 text-fg">{t("reviews.write")}</h2>
                <ReviewForm language={language} appointmentId={a.id} />
              </section>
            ) : written ? (
              <section className="flex flex-col gap-1">
                <h2 className="bv-type-title2 text-fg">{t("reviews.mine.title")}</h2>
                <ul className="border-t border-border">
                  <MyReviewRow review={written} language={language} />
                </ul>
              </section>
            ) : null}

            {forms.length > 0 ? (
              <section className="flex flex-col gap-3">
                <h2 className="bv-type-title2 text-fg">{t("appointment.forms.title")}</h2>
                <ul className="divide-y divide-border border-y border-border">
                  {forms.map((f) => (
                    <li key={f.formId}>
                      <Link
                        href={`/${language}/account/bookings/${a.id}/forms/${f.formId}`}
                        className="flex min-h-14 items-center justify-between gap-4 py-3 hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span className="flex flex-col">
                          <span className="bv-type-body text-fg">
                            {localized(f.title, language)}
                          </span>
                          {!f.required ? (
                            <span className="bv-type-caption text-fg-muted">
                              {t("appointment.forms.optional")}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={`bv-type-label shrink-0 ${f.done ? "text-fg-muted" : "text-primary"}`}
                        >
                          {f.done ? t("appointment.forms.done") : t("appointment.forms.todo")} ›
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="flex flex-col gap-2">
              <ul className="divide-y divide-border border-y border-border">
                {a.booking.items.map((i) => (
                  <li key={i.variantId + i.start} className="flex justify-between gap-4 py-3">
                    <span className="flex flex-col">
                      <span className="bv-type-body text-fg">
                        {names.get(i.variantId)?.service ?? i.serviceName}
                        {(names.get(i.variantId)?.variant ?? i.variantName)
                          ? ` · ${names.get(i.variantId)?.variant ?? i.variantName}`
                          : ""}
                      </span>
                      <span className="bv-type-caption text-fg-muted">
                        {t("booking.review.with", { name: i.staffName })}
                        {i.addons.length > 0 ? ` · ${i.addons.map((x) => x.name).join(", ")}` : ""}
                      </span>
                    </span>
                    <span className="bv-type-body text-fg">
                      {price(
                        i.priceMinor + i.addons.reduce((s, x) => s + x.priceMinor, 0),
                        i.currency,
                        language,
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex justify-between">
                <span className="bv-type-body-strong text-fg">{t("booking.review.total")}</span>
                <span className="bv-type-body-strong text-fg">
                  {price(a.booking.totalMinor, a.booking.currency, language)}
                </span>
              </div>
              {a.payment && a.payment.state !== "NOT_REQUIRED" && !finished ? (
                <>
                  <div className="flex justify-between">
                    <span className="bv-type-body text-fg">
                      {a.payment.state === "PAID"
                        ? t("appointment.depositPaid")
                        : t("payment.dueNow")}
                    </span>
                    <span className="bv-type-body text-fg">
                      {price(a.payment.dueNowMinor, a.payment.currency, language)}
                    </span>
                  </div>
                  {a.payment.atVenueMinor > 0 ? (
                    <div className="flex justify-between">
                      <span className="bv-type-body text-fg-muted">
                        {t("appointment.payAtVenueLeft")}
                      </span>
                      <span className="bv-type-body text-fg-muted">
                        {price(a.payment.atVenueMinor, a.payment.currency, language)}
                      </span>
                    </div>
                  ) : null}
                </>
              ) : null}
            </section>

            {!finished && a.booking.policy.cancellationWindowMinutes > 0 ? (
              <div className="flex flex-col gap-1">
                <p className="bv-type-label text-fg">
                  {freeStillOpen
                    ? t("booking.review.freeUntil", {
                        time: `${formatDualDate(free, prefs, { weekday: true }).primary}, ${formatDualTime(free, prefs).primary} (${formatDualDate(free, prefs, { weekday: true }).secondary}, ${formatDualTime(free, prefs).secondary})`,
                      })
                    : t("booking.review.freeEnded")}
                </p>
                {a.booking.policy.lateCancelFeePercent ? (
                  <p className="bv-type-body text-fg-muted">
                    {t(freeStillOpen ? "booking.review.lateFee" : "booking.review.lateFeeNow", {
                      percent: a.booking.policy.lateCancelFeePercent,
                    })}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
          <aside className="flex flex-col gap-4 rounded-xl border border-border bg-surface-raised p-5 lg:sticky lg:top-6">
            {a.place ? (
              <div className="flex flex-col gap-1">
                <Link
                  href={venueHref!}
                  className="flex flex-col rounded-md focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <span className="bv-type-title2 text-fg">{business}</span>
                  {a.place.landmark ? (
                    <span className="bv-type-caption text-fg-muted">{a.place.landmark}</span>
                  ) : null}
                </Link>
              </div>
            ) : null}
            <div className="flex flex-col gap-3">
              {a.canReschedule ? (
                <Link
                  href={`/${language}/account/bookings/${a.id}/reschedule`}
                  className={secondary}
                >
                  {t("appointment.reschedule")}
                </Link>
              ) : a.cancellation.allowed && a.status === "CONFIRMED" ? (
                <p className="bv-type-body text-fg-muted">{t("appointment.callToReschedule")}</p>
              ) : null}
              {a.cancellation.allowed ? (
                <CancelBooking
                  language={language}
                  appointmentId={a.id}
                  request={a.status === "REQUESTED"}
                  feeText={cancelNotice(a, language, t)}
                  creditWith={
                    (a.payment?.paidMinor ?? 0) > 0 ? (a.place?.businessName ?? null) : null
                  }
                />
              ) : null}
              {finished && venueHref ? (
                <Link href={`${venueHref}/book`} className={primary}>
                  {a.status === "DECLINED"
                    ? t("appointment.findAnother")
                    : t("appointment.bookAgain")}
                </Link>
              ) : null}
            </div>
            {a.place?.phone && !finished ? (
              <a
                href={`tel:${a.place.phone}`}
                className="bv-type-label inline-flex min-h-12 items-center justify-center gap-2 text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                <Icon name="phone" size={18} />
                {t("venue.call")}
              </a>
            ) : null}
          </aside>
        </div>
      </main>
    </div>
  );
}
