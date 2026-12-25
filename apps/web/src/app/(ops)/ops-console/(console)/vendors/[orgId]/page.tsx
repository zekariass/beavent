import Link from "next/link";
import { localized, type MessageKey } from "@beavent/i18n";
import { ActionDialog, ReasonField } from "@/components/ops/ActionDialog";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Stamp } from "@/components/ops/Stamp";
import { Badge, Empty, PageTitle, Pill, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { codeText } from "@/lib/ops/format";
import { adminT, confirmText } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { amount, VENDOR_AUDIT_ACTIONS, vendorStateText, vendorStateTone } from "@/lib/ops/vendors";
import { DecisionForm } from "../../reviews/DecisionForm";
import { restoreListing, suspendListing } from "./actions";

const LISTING = "admin.marketplace.review";
const PAYMENTS = "admin.payments.view";
const MODERATION = "admin.moderation";
const AUDIT = "admin.audit.view";

const COUNTS = [
  ["requests", "admin.vendors.count.requests"],
  ["openRequests", "admin.vendors.count.openRequests"],
  ["held", "admin.vendors.count.held"],
  ["confirmed", "admin.vendors.count.confirmed"],
  ["completed", "admin.vendors.count.completed"],
  ["cancelled", "admin.vendors.count.cancelled"],
  ["expired", "admin.vendors.count.expired"],
] as const satisfies readonly (readonly [string, MessageKey])[];

const link = "inline-flex min-h-12 items-center text-primary hover:underline";

/**
 * One event vendor for staff (docs/11 §9): its settings, packages, requests and bookings, money through Beavent, the
 * latest reviews and what staff did; suspending the listing and lifting it.
 */
export default async function VendorPage({
  params,
  searchParams,
}: PageProps<"/ops-console/vendors/[orgId]">) {
  const { orgId } = await params;
  const { done } = (await searchParams) as { done?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const can = (permission: string) => me.permissions.includes(permission);
  const [found, stepUp, audit] = await Promise.all([
    api.GET("/v1/admin/vendors/{orgId}", { params: { path: { orgId } } }),
    hasStepUp(),
    can(AUDIT)
      ? api.GET("/v1/admin/audit-log", { params: { query: { targetId: orgId, limit: 20 } } })
      : null,
  ]);
  const back = (
    <p className="bv-type-body mb-2">
      <Link href={adminPath("/vendors")} className={link}>
        {t("admin.vendors.back")}
      </Link>
    </p>
  );
  const vendor360 = found.data;
  if (!vendor360) {
    if (found.response.status !== 404) unwrap(found);
    return (
      <>
        {back}
        <PageTitle title={t("admin.nav.vendors")} />
        <Empty>{t("admin.vendors.notFound")}</Empty>
      </>
    );
  }
  const v = vendor360.vendor;
  const [doneCode, doneCount] = (done ?? "").split(".");
  const doneText =
    doneCode === "suspended"
      ? Number(doneCount ?? 0) > 0
        ? t("admin.vendors.done.suspendedHolds", { count: Number(doneCount) })
        : t("admin.vendors.done.suspended")
      : doneCode === "restored"
        ? t("admin.vendors.done.restored")
        : null;
  const categoryName = (code: string) =>
    localized(v.categories.find((c) => c.code === code)?.name, language) || code;
  const { minGuests: min, maxGuests: max } = vendor360;
  const guests =
    min != null && max != null
      ? t("admin.vendors.guestsRange", { min, max })
      : min != null
        ? t("admin.vendors.guestsFrom", { min })
        : max != null
          ? t("admin.vendors.guestsUpTo", { max })
          : t("admin.vendors.guestsAny");
  const suspension = vendor360.suspension;
  const reasonLabel = t("admin.vendors.reasonLabel");
  const reasonHint = t("admin.vendors.reasonHint");
  const allReviews = withParams(adminPath("/reviews"), {
    status: "ALL",
    subject: "VENDOR",
    orgId,
  });
  return (
    <>
      {back}
      <PageTitle
        title={v.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Pill tone={vendorStateTone(v.state)} title={v.state}>
              {vendorStateText(t, v.state)}
            </Pill>
            <span>
              {v.slug} · {v.marketCode}
            </span>
          </span>
        }
      />
      {doneText && (
        <p role="status" className="bv-type-body mb-6 max-w-xl rounded-lg bg-success-subtle p-4">
          {doneText}
        </p>
      )}

      {suspension && (
        <dl className="bv-type-body mb-8 grid max-w-3xl gap-x-6 gap-y-2 rounded-lg bg-danger-subtle p-5 sm:grid-cols-[auto_1fr]">
          <dt className="text-fg-muted">{t("admin.vendors.suspendedSince")}</dt>
          <dd>
            <Stamp value={suspension.at} language={language} />
          </dd>
          {suspension.byName && (
            <>
              <dt className="text-fg-muted">{t("admin.vendors.suspendedBy")}</dt>
              <dd>{suspension.byName}</dd>
            </>
          )}
          <dt className="text-fg-muted">{t("admin.vendors.reason")}</dt>
          <dd className="whitespace-pre-line">{suspension.reason}</dd>
        </dl>
      )}

      <section aria-labelledby="listing" className="mb-10 flex max-w-3xl flex-col gap-3">
        <h2 id="listing" className="bv-type-title2">
          {t("admin.vendors.listing")}
        </h2>
        {!can(LISTING) ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.vendors.noListingRole", { permission: LISTING })}
          </p>
        ) : !stepUp ? (
          <ConfirmPanel what="" text={confirmText(t, t("admin.vendors.stepUpWhat"))} />
        ) : suspension ? (
          <div className="flex flex-wrap gap-3">
            <ActionDialog
              trigger={t("admin.vendors.restore")}
              title={t("admin.vendors.restoreTitle")}
              description={t("admin.vendors.restoreBody")}
              submitLabel={t("admin.vendors.restoreSubmit")}
              cancelLabel={t("admin.cancel")}
              action={restoreListing.bind(null, orgId)}
            >
              <ReasonField label={reasonLabel} hint={reasonHint} />
            </ActionDialog>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            <ActionDialog
              trigger={t("admin.vendors.suspend")}
              title={t("admin.vendors.suspendTitle")}
              description={t("admin.vendors.suspendBody")}
              submitLabel={t("admin.vendors.suspendSubmit")}
              cancelLabel={t("admin.cancel")}
              tone="danger"
              action={suspendListing.bind(null, orgId)}
            >
              <ReasonField label={reasonLabel} hint={reasonHint} />
            </ActionDialog>
          </div>
        )}
      </section>

      <section aria-labelledby="settings" className="mb-10 max-w-3xl">
        <h2 id="settings" className="bv-type-title2 mb-3">
          {t("admin.vendors.settings")}
        </h2>
        <dl className="bv-type-body grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
          <dt className="text-fg-muted">{t("admin.vendors.organization")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <Link href={adminPath(`/organizations/${orgId}`)} className={link}>
              {v.name}
            </Link>
            <Badge status={vendor360.organizationStatus} />
          </dd>
          <dt className="text-fg-muted">{t("admin.vendors.col.categories")}</dt>
          <dd>{v.categories.map((c) => localized(c.name, language)).join(", ") || "—"}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.base")}</dt>
          <dd>{[v.landmark, v.area].filter(Boolean).join(", ") || "—"}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.marketplace")}</dt>
          <dd>
            <Badge status={v.marketplaceStatus} />
          </dd>
          <dt className="text-fg-muted">{t("admin.vendors.capability")}</dt>
          <dd>
            {vendor360.capabilityEnabled
              ? t("admin.vendors.capabilityOn")
              : t("admin.vendors.capabilityOff")}
          </dd>
          <dt className="text-fg-muted">{t("admin.col.status")}</dt>
          <dd>
            <Badge status={vendor360.profileStatus} />
          </dd>
          <dt className="text-fg-muted">{t("admin.vendors.eventsPerDay")}</dt>
          <dd>{vendor360.eventsPerDay}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.guests")}</dt>
          <dd>{guests}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.deposit")}</dt>
          <dd>{t("admin.vendors.percent", { percent: vendor360.depositPercent })}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.freeCancel")}</dt>
          <dd>{t("admin.vendors.daysBefore", { days: vendor360.freeCancelDays })}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.restDue")}</dt>
          <dd>{t("admin.vendors.restDueDays", { days: vendor360.balanceDueDays })}</dd>
          <dt className="text-fg-muted">{t("admin.vendors.since")}</dt>
          <dd>
            <Stamp value={vendor360.createdAt} language={language} />
          </dd>
        </dl>
      </section>

      <section aria-labelledby="packages" className="mb-10 max-w-3xl">
        <h2 id="packages" className="bv-type-title2 mb-3">
          {t("admin.vendors.packages")}
        </h2>
        {vendor360.packages.length === 0 ? (
          <Empty>{t("admin.vendors.noPackages")}</Empty>
        ) : (
          <ul className="bv-type-body divide-y divide-border border-y border-border">
            {vendor360.packages.map((p) => {
              const price = amount(p.price, language);
              return (
                <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="flex flex-col gap-1">
                    <p className="font-semibold">{localized(p.name, language)}</p>
                    <p className="bv-type-caption text-fg-muted">{categoryName(p.categoryCode)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      {p.pricing === "PER_GUEST"
                        ? t("admin.vendors.perGuest", { price })
                        : t("admin.vendors.fixed", { price })}
                    </span>
                    {p.status !== "ACTIVE" && <Badge status={p.status} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="activity" className="mb-10 max-w-3xl">
        <h2 id="activity" className="bv-type-title2 mb-3">
          {t("admin.vendors.activity")}
        </h2>
        <dl className="bv-type-body grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
          {COUNTS.map(([field, label]) => (
            <div key={field} className="contents">
              <dt className="text-fg-muted">{t(label)}</dt>
              <dd>{vendor360.counts[field]}</dd>
            </div>
          ))}
        </dl>
        {can(PAYMENTS) && (
          <p className="bv-type-body mt-2">
            <Link href={withParams(adminPath("/vendor-bookings"), { orgId })} className={link}>
              {t("admin.vendors.seeBookings")}
            </Link>
          </p>
        )}
      </section>

      <section aria-labelledby="money" className="mb-10 max-w-3xl">
        <h2 id="money" className="bv-type-title2 mb-3">
          {t("admin.vendors.money")}
        </h2>
        {!vendor360.totals ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.vendors.moneyNoAccess", { permission: PAYMENTS })}
          </p>
        ) : (
          <dl className="bv-type-body grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
            <dt className="text-fg-muted">{t("admin.vendors.money.booked")}</dt>
            <dd>{amount(vendor360.totals.booked, language)}</dd>
            <dt className="text-fg-muted">{t("admin.vendors.money.paidOnline")}</dt>
            <dd>{amount(vendor360.totals.paidOnline, language)}</dd>
            <dt className="text-fg-muted">{t("admin.vendors.money.refunded")}</dt>
            <dd>{amount(vendor360.totals.refunded, language)}</dd>
            <dt className="text-fg-muted">{t("admin.vendors.money.fees")}</dt>
            <dd>{amount(vendor360.totals.fees, language)}</dd>
          </dl>
        )}
      </section>

      <section aria-labelledby="reviews" className="mb-10 max-w-3xl">
        <h2 id="reviews" className="bv-type-title2 mb-3">
          {t("admin.vendors.reviews")}
        </h2>
        {!can(MODERATION) ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.vendors.reviewsNoAccess", { permission: MODERATION })}
          </p>
        ) : vendor360.reviews.length === 0 ? (
          <Empty>{t("admin.vendors.noReviews")}</Empty>
        ) : (
          <>
            <ul className="bv-type-body divide-y divide-border border-y border-border">
              {vendor360.reviews.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 py-4">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">
                      {r.authorName ?? t("admin.reviews.noName")}
                    </span>
                    <span className="text-fg-muted">
                      {t("admin.reviews.rating", { rating: r.rating })}
                    </span>
                    <Badge status={r.status} />
                  </p>
                  {r.body && <p className="whitespace-pre-line">{r.body}</p>}
                  <p className="bv-type-caption text-fg-muted">
                    <Stamp value={r.createdAt} language={language} />
                  </p>
                  <DecisionForm
                    reviewId={r.id}
                    status={r.status}
                    reported={r.reports.some(
                      (x) => x.status === "OPEN" || x.status === "IN_REVIEW",
                    )}
                  />
                </li>
              ))}
            </ul>
            <p className="bv-type-body mt-2">
              <Link href={allReviews} className={link}>
                {t("admin.vendors.allReviews")}
              </Link>
            </p>
          </>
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
          <ul className="bv-type-body divide-y divide-border border-y border-border">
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
      </section>
    </>
  );
}
