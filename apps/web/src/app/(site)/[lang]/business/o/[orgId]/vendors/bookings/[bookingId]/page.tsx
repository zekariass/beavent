import Link from "next/link";
import { dualInline } from "@beavent/venue";
import {
  bookingActions,
  bookingStatus,
  restLineKey,
  todayIn,
} from "@beavent/venue/vendors-console";
import { BookingActions } from "@/components/vendors-console/BookingActions";
import { Blocked } from "@/components/vendors-console/Blocked";
import { Dual } from "@/components/vendors-console/Dual";
import { Facts } from "@/components/vendors-console/Facts";
import {
  Notice,
  PageHeader,
  Section,
  StatusLabel,
  textButtonClass,
} from "@/components/business/ui";
import { portalApi } from "@/lib/business/session";
import { routeLanguage } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { findBooking } from "@/lib/vendors-console/data";
import { vendorFormat } from "@/lib/vendors-console/format";
import { cancelBooking, recordRest } from "../../actions";

/**
 * One booking: the customer, the day, what was agreed and where the payment stands (the deposit paid through Beavent, the
 * rest due on a date, settled directly or online). The rest paid directly is recorded here (audited); cancelling gives
 * everything paid back, needs `refunds.create` and asks for a one-time code above the refund threshold.
 */
export default async function BookingPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/bookings/[bookingId]">) {
  const { lang, orgId, bookingId } = await params;
  const language = routeLanguage(lang);
  const f = vendorFormat(language);
  const { t } = f;
  const title = t("vendorConsole.booking.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "quotes")) return <Blocked language={language} title={title} />;
  const booking = await findBooking(await portalApi(language), orgId, bookingId);
  const base = `/${language}/business/o/${orgId}/vendors`;
  const back = (
    <Link href={`${base}/bookings`} className={textButtonClass}>
      ‹ {t("vendorConsole.bookings.title")}
    </Link>
  );
  if (!booking) {
    return (
      <>
        <PageHeader title={title} back={back} />
        <Notice tone="warning">{t("vendorsConsole.booking.notFound")}</Notice>
      </>
    );
  }
  const status = bookingStatus(booking);
  const actions = bookingActions(booking, access.rights, todayIn(booking.timezone));
  // Not due once the booking is cancelled (docs/11 §4), else how it was settled or the day it is due by.
  const restLine = t(restLineKey(booking), { date: dualInline(f.day(booking.balanceDueOn)) });
  return (
    <>
      <PageHeader
        back={back}
        title={
          [booking.customerName, booking.guests ? f.guests(booking.guests) : null]
            .filter(Boolean)
            .join(" \u00B7 ") || booking.description
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StatusLabel tone={status.tone}>{t(status.key)}</StatusLabel>
            <span>{booking.description}</span>
          </span>
        }
      />
      {booking.status === "HELD" ? (
        <Notice tone="info">{t("vendorConsole.booking.heldNote")}</Notice>
      ) : null}
      {booking.status === "CANCELLED" ? (
        <Notice tone="danger">
          {t(`vendorConsole.booking.cancelledBy.${booking.cancelledBy ?? "SYSTEM"}`)}
          {booking.cancelReason ? ` ${booking.cancelReason}` : ""}
          {booking.refund && booking.refund.state !== "NONE"
            ? ` ${t("vendorConsole.booking.refund", {
                amount: f.money(booking.refund.amount),
                state: t(`vendorConsole.booking.refundState.${booking.refund.state}`),
              })}`
            : ""}
        </Notice>
      ) : null}
      <div className="flex max-w-160 flex-col gap-8">
        <Section title={t("vendorConsole.booking.event")}>
          <Facts
            rows={[
              {
                label: t("vendorConsole.request.date"),
                value: <Dual value={f.day(booking.eventOn)} className="items-end" />,
              },
              ...(booking.guests
                ? [
                    {
                      label: t("vendorConsole.booking.guests"),
                      value: String(booking.guests),
                      strong: true,
                    },
                  ]
                : []),
              ...(booking.place
                ? [{ label: t("vendorConsole.request.place"), value: booking.place }]
                : []),
              { label: t("vendorConsole.booking.agreed"), value: booking.description },
              ...(booking.customerPhone
                ? [
                    {
                      label: t("vendorConsole.booking.call"),
                      value: (
                        <a
                          href={`tel:${booking.customerPhone}`}
                          className="font-semibold text-primary hover:underline"
                          dir="ltr"
                        >
                          {booking.customerPhone}
                        </a>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </Section>
        <Section title={t("vendorConsole.booking.payment")}>
          <Facts
            rows={[
              {
                label: t("vendorConsole.quote.total"),
                value: f.money(booking.total),
                strong: true,
              },
              {
                label: t("vendorConsole.booking.depositPaid"),
                hint: t("vendorConsole.booking.throughBeavent"),
                value: f.money(booking.paid),
              },
              {
                label: t("vendorConsole.booking.rest"),
                hint: restLine,
                value: f.money(booking.balance),
              },
              {
                label: t("vendorConsole.booking.freeCancel", {
                  date: dualInline(f.day(booking.freeCancelOn)),
                }),
                value: "",
              },
            ]}
          />
        </Section>
        {actions.recordRest || actions.cancel ? (
          <BookingActions
            language={language}
            recordRest={actions.recordRest}
            cancel={actions.cancel}
            restAmount={f.money(booking.balance)}
            paidAmount={f.money(booking.paid)}
            customer={booking.customerName ?? ""}
            record={recordRest.bind(null, language, orgId, booking.id)}
            cancelBooking={cancelBooking.bind(null, language, orgId, booking.id)}
          />
        ) : null}
      </div>
    </>
  );
}
