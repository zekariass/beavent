import Link from "next/link";
import type { MessageKey } from "@beavent/i18n";
import { dualDayLine } from "@beavent/venue/vendors";
import { ActionDialog, ReasonField } from "@/components/ops/ActionDialog";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Stamp } from "@/components/ops/Stamp";
import { Badge, Empty, PageTitle, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { codeText } from "@/lib/ops/format";
import { adminT, confirmText } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { amount, bookingCodeText, VENDOR_AUDIT_ACTIONS } from "@/lib/ops/vendors";
import { cancelBooking } from "./actions";

const PAYMENTS = "admin.payments.view";
const REFUND = "admin.payments.refund";
const AUDIT = "admin.audit.view";

const link = "inline-flex min-h-12 items-center text-primary hover:underline";
const rows = "bv-type-body divide-y divide-border border-y border-border";
const pairs = "bv-type-body grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]";

/**
 * One vendor booking for staff (docs/11 §9): the quote, deposit and rest, Beavent's fee, refunds, the vendor's payout,
 * the history, and cancelling it for one side under that side's terms.
 */
export default async function VendorBookingPage({
  params,
  searchParams,
}: PageProps<"/ops-console/vendor-bookings/[bookingId]">) {
  const { bookingId } = await params;
  const { done } = (await searchParams) as { done?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const can = (permission: string) => me.permissions.includes(permission);
  const back = (
    <p className="bv-type-body mb-2">
      <Link href={adminPath("/vendor-bookings")} className={link}>
        {t("admin.vendorBookings.back")}
      </Link>
    </p>
  );
  if (!can(PAYMENTS)) {
    return (
      <>
        {back}
        <PageTitle title={t("admin.nav.vendorBookings")} />
        <Empty>{t("admin.vendorBookings.noAccess", { permission: PAYMENTS })}</Empty>
      </>
    );
  }
  const [found, stepUp, audit] = await Promise.all([
    api.GET("/v1/admin/vendor-bookings/{bookingId}", { params: { path: { bookingId } } }),
    hasStepUp(),
    can(AUDIT)
      ? api.GET("/v1/admin/audit-log", { params: { query: { targetId: bookingId, limit: 20 } } })
      : null,
  ]);
  const d = found.data;
  if (!d) {
    if (found.response.status !== 404) unwrap(found);
    return (
      <>
        {back}
        <PageTitle title={t("admin.nav.vendorBookings")} />
        <Empty>{t("admin.vendorBookings.notFound")}</Empty>
      </>
    );
  }
  const b = d.booking;
  const day = (value: string) => dualDayLine(value, language);
  const eventKey = `eventType.${d.eventType}` as MessageKey;
  const eventType = t(eventKey) === eventKey ? d.eventType : t(eventKey);
  const unit = amount(d.unitPrice, language);
  const terms = d.cancelTerms;
  const refundReason = (code: string) => {
    const key = `admin.refunds.reason.${code}` as MessageKey;
    return t(key) === key ? code : t(key);
  };
  const reasonLabel = t("admin.vendorBookings.cancelReason");
  const reasonHint = t("admin.vendors.reasonHint");
  return (
    <>
      {back}
      <PageTitle
        title={b.vendorName}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={b.status} />
            <span>
              {day(b.eventOn)} · {t("admin.vendorBookings.order")} {b.orderNumber} · {b.marketCode}
            </span>
          </span>
        }
      />
      {done === "cancelled" && (
        <p role="status" className="bv-type-body mb-6 max-w-xl rounded-lg bg-success-subtle p-4">
          {t("admin.vendorBookings.done.cancelled")}
        </p>
      )}

      <section aria-labelledby="what" className="mb-10 max-w-3xl">
        <h2 id="what" className="bv-type-title2 mb-3">
          {t("admin.vendorBookings.what")}
        </h2>
        <dl className={pairs}>
          <dt className="text-fg-muted">{t("admin.vendors.col.vendor")}</dt>
          <dd>
            <Link href={adminPath(`/vendors/${b.orgId}`)} className={link}>
              {b.vendorName}
            </Link>
          </dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.col.customer")}</dt>
          <dd>{b.customerName ?? t("admin.vendorBookings.noName")}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.event")}</dt>
          <dd>
            {eventType} · {day(b.eventOn)}
          </dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.guests")}</dt>
          <dd>{d.guests}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.quote")}</dt>
          <dd className="whitespace-pre-line">{d.description}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.price")}</dt>
          <dd>
            {d.pricing === "PER_GUEST"
              ? t("admin.vendorBookings.perGuestTimes", { price: unit, quantity: d.quantity })
              : t("admin.vendors.fixed", { price: unit })}
          </dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.total")}</dt>
          <dd className="font-semibold">{amount(b.total, language)}</dd>
          <dt className="text-fg-muted">
            {t("admin.vendorBookings.depositPercent", { percent: d.depositPercent })}
          </dt>
          <dd>{amount(b.deposit, language)}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.rest")}</dt>
          <dd>{amount(b.balance, language)}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.restDue")}</dt>
          <dd>{day(d.balanceDueOn)}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.freeCancel")}</dt>
          <dd>{day(d.freeCancelOn)}</dd>
        </dl>
      </section>

      <section aria-labelledby="money" className="mb-10 max-w-3xl">
        <h2 id="money" className="bv-type-title2 mb-3">
          {t("admin.vendors.money")}
        </h2>
        <dl className={pairs}>
          <dt className="text-fg-muted">{t("admin.vendorBookings.paid")}</dt>
          <dd>{amount(d.paid, language)}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.refunded")}</dt>
          <dd>{amount(d.refunded, language)}</dd>
          {/* Exact once the booking is over (docs/11 §4): cancelled, the share of what the vendor keeps; completed,
              all of it charged. While it stands, the fee on the whole quote, collected as it is paid. */}
          <dt className="text-fg-muted">
            {t(
              b.status === "CANCELLED" || b.status === "COMPLETED"
                ? "admin.vendorBookings.feeCharged"
                : "admin.vendorBookings.fee",
            )}
          </dt>
          <dd>{d.fee ? amount(d.fee, language) : t("admin.vendorBookings.noFee")}</dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.restSettled")}</dt>
          <dd>
            {b.status === "CANCELLED" && d.balanceSettled !== "DIRECT" && b.balance.amountMinor > 0
              ? t("admin.vendorBookings.settled.cancelled")
              : d.balanceSettled
                ? bookingCodeText(t, "settled", d.balanceSettled)
                : t("admin.vendorBookings.settled.open")}
          </dd>
          <dt className="text-fg-muted">{t("admin.vendorBookings.orderStatus")}</dt>
          <dd>
            <Badge status={d.orderStatus} />
          </dd>
          {d.confirmedAt && (
            <>
              <dt className="text-fg-muted">{t("admin.vendorBookings.confirmedAt")}</dt>
              <dd>
                <Stamp value={d.confirmedAt} language={language} />
              </dd>
            </>
          )}
          {d.completedAt && (
            <>
              <dt className="text-fg-muted">{t("admin.vendorBookings.completedAt")}</dt>
              <dd>
                <Stamp value={d.completedAt} language={language} />
              </dd>
            </>
          )}
        </dl>
      </section>

      <section aria-labelledby="payments" className="mb-10 max-w-3xl">
        <h2 id="payments" className="bv-type-title2 mb-3">
          {t("admin.vendorBookings.payments")}
        </h2>
        {d.installments.length === 0 ? (
          <Empty>{t("admin.empty.nothing")}</Empty>
        ) : (
          <ul className={rows}>
            {d.installments.map((i) => (
              <li key={i.kind} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex flex-col">
                  <span className="font-semibold">{bookingCodeText(t, "kind", i.kind)}</span>
                  {i.kind === "BALANCE" && i.status === "DUE" && (
                    <span className="bv-type-caption text-fg-muted">
                      {t("admin.vendorBookings.dueBy", { day: day(d.balanceDueOn) })}
                    </span>
                  )}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  {amount(i.amount, language)}
                  <Badge status={i.status} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="refunds" className="mb-10 max-w-3xl">
        <h2 id="refunds" className="bv-type-title2 mb-3">
          {t("admin.vendorBookings.refunds")}
        </h2>
        {d.refunds.length === 0 ? (
          <Empty>{t("admin.vendorBookings.noRefunds")}</Empty>
        ) : (
          <ul className={rows}>
            {d.refunds.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <span className="flex flex-col gap-1">
                  <span className="font-semibold">{amount(r.amount, language)}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {bookingCodeText(t, "method", r.method)} · {refundReason(r.reason)}
                  </span>
                  <span className="bv-type-caption text-fg-muted">
                    <Stamp value={r.createdAt} language={language} />
                  </span>
                </span>
                <Badge status={r.status} />
              </li>
            ))}
          </ul>
        )}
        <p className="bv-type-body mt-2">
          <Link href={adminPath("/refunds")} className={link}>
            {t("admin.vendorBookings.openRefunds")}
          </Link>
        </p>
      </section>

      <section aria-labelledby="payout" className="mb-10 max-w-3xl">
        <h2 id="payout" className="bv-type-title2 mb-3">
          {t("admin.vendorBookings.payout")}
        </h2>
        {d.releases.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("admin.vendorBookings.noRelease")}</p>
        ) : (
          <ul className={rows}>
            {d.releases.map((r) => (
              <li
                key={`${r.releaseAt}-${r.amount.amountMinor}`}
                className="flex flex-wrap items-start justify-between gap-3 py-3"
              >
                <span className="flex flex-col gap-1">
                  <span className="font-semibold">{amount(r.amount, language)}</span>
                  <span className="bv-type-caption text-fg-muted">
                    <Stamp value={r.releaseAt} language={language} />
                  </span>
                </span>
                <Badge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.cancellation && (
        <section aria-labelledby="cancellation" className="mb-10 max-w-3xl">
          <h2 id="cancellation" className="bv-type-title2 mb-3">
            {t("admin.vendorBookings.cancelled")}
          </h2>
          <dl className={pairs}>
            <dt className="text-fg-muted">{t("admin.vendorBookings.cancelled")}</dt>
            <dd>
              <Stamp value={d.cancellation.at} language={language} />
            </dd>
            <dt className="text-fg-muted">{t("admin.vendorBookings.cancelledFor")}</dt>
            <dd>{bookingCodeText(t, "by", d.cancellation.by)}</dd>
            {d.cancellation.staffName !== undefined || d.history.some(isStaff) ? (
              <>
                <dt className="text-fg-muted">{t("admin.vendorBookings.actor.PLATFORM_ADMIN")}</dt>
                <dd>{d.cancellation.staffName ?? t("admin.vendorBookings.aStaffMember")}</dd>
              </>
            ) : null}
            {d.cancellation.reason && (
              <>
                <dt className="text-fg-muted">{t("admin.vendors.reason")}</dt>
                <dd className="whitespace-pre-line">{d.cancellation.reason}</dd>
              </>
            )}
          </dl>
        </section>
      )}

      <section aria-labelledby="cancel" className="mb-10 flex max-w-3xl flex-col gap-3">
        <h2 id="cancel" className="bv-type-title2">
          {t("admin.vendorBookings.cancel")}
        </h2>
        {!terms.cancellable ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.vendorBookings.notCancellable")}
          </p>
        ) : !can(REFUND) ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.vendorBookings.cancelNoRole", { permission: REFUND })}
          </p>
        ) : !stepUp ? (
          <ConfirmPanel what="" text={confirmText(t, t("admin.vendorBookings.stepUpWhat"))} />
        ) : (
          <>
            <p className="bv-type-body text-fg-muted">{t("admin.vendorBookings.cancelIntro")}</p>
            <div className="flex flex-wrap gap-3">
              <ActionDialog
                trigger={t("admin.vendorBookings.cancelForVendor")}
                title={t("admin.vendorBookings.cancelForVendorTitle")}
                description={t("admin.vendorBookings.cancelForVendorBody", {
                  amount: amount(terms.backForVendor, language),
                })}
                submitLabel={t("admin.vendorBookings.cancelSubmit")}
                cancelLabel={t("admin.cancel")}
                tone="danger"
                action={cancelBooking.bind(null, bookingId, "VENDOR")}
              >
                <ReasonField label={reasonLabel} hint={reasonHint} />
              </ActionDialog>
              <ActionDialog
                trigger={t("admin.vendorBookings.cancelForCustomer")}
                title={t("admin.vendorBookings.cancelForCustomerTitle")}
                description={t("admin.vendorBookings.cancelForCustomerBody", {
                  amount: amount(terms.backForCustomer, language),
                  day: day(terms.freeCancelOn),
                })}
                submitLabel={t("admin.vendorBookings.cancelSubmit")}
                cancelLabel={t("admin.cancel")}
                tone="danger"
                action={cancelBooking.bind(null, bookingId, "CUSTOMER")}
              >
                <ReasonField label={reasonLabel} hint={reasonHint} />
              </ActionDialog>
            </div>
          </>
        )}
        <p className="bv-type-caption text-fg-muted">{t("admin.vendorBookings.disputes")}</p>
      </section>

      <section aria-labelledby="history" className="mb-10 max-w-3xl">
        <h2 id="history" className="bv-type-title2 mb-3">
          {t("admin.vendorBookings.history")}
        </h2>
        {d.history.length === 0 ? (
          <Empty>{t("admin.empty.nothing")}</Empty>
        ) : (
          <ul className={rows}>
            {d.history.map((h, index) => (
              <li key={`${h.at}-${index}`} className="flex flex-col gap-1 py-3">
                <p className="flex flex-wrap items-center gap-2">
                  {h.fromStatus && (
                    <>
                      <Badge status={h.fromStatus} />
                      <span aria-hidden className="text-fg-muted">
                        →
                      </span>
                    </>
                  )}
                  <Badge status={h.toStatus} />
                  <span className="text-fg-muted">{bookingCodeText(t, "actor", h.actorKind)}</span>
                </p>
                <p className="bv-type-caption text-fg-muted">
                  <Stamp value={h.at} language={language} />
                </p>
                {h.reason && <p>{h.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="trail" className="max-w-3xl">
        <h2 id="trail" className="bv-type-title2 mb-3">
          {t("admin.vendors.trail")}
        </h2>
        {!audit ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.person.trailNoAccess", { permission: AUDIT })}
          </p>
        ) : !audit.data ? (
          <p role="alert" className="bv-type-label text-danger">
            {t("admin.person.trailFailed")}
          </p>
        ) : audit.data.items.length === 0 ? (
          <Empty>{t("admin.vendors.trailEmpty")}</Empty>
        ) : (
          <ul className={rows}>
            {audit.data.items.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 py-3">
                <p className="font-semibold">
                  {VENDOR_AUDIT_ACTIONS[a.action] ? t(VENDOR_AUDIT_ACTIONS[a.action]!) : a.action}
                </p>
                <p className="text-fg-muted">{codeText(t, "actor", a.actorKind)}</p>
                <p className="text-fg-muted">
                  <Stamp value={a.occurredAt} language={language} />
                </p>
                {a.reason && <p>{a.reason}</p>}
              </li>
            ))}
          </ul>
        )}
        {audit?.data && (
          <p className="bv-type-body mt-2">
            <Link
              href={withParams(adminPath("/audit"), {
                orgId: b.orgId,
                action: "vendor_booking.cancelled_by_staff",
              })}
              className={link}
            >
              {t("admin.vendorBookings.auditLink")}
            </Link>
          </p>
        )}
      </section>
    </>
  );
}

const isStaff = (h: { actorKind: string; toStatus: string }) =>
  h.actorKind === "PLATFORM_ADMIN" && h.toStatus === "CANCELLED";
