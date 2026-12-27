import Link from "next/link";
import { dualDayLine } from "@beavent/venue/vendors";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Table,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { amount, VENDOR_BOOKING_STATES } from "@/lib/ops/vendors";

const PAYMENTS = "admin.payments.view";

/** Bookings of event vendors in the reader's markets, newest first: one vendor's with `orgId`, a state with `status`. */
export default async function VendorBookingsPage({
  searchParams,
}: PageProps<"/ops-console/vendor-bookings">) {
  const { language, t } = await adminT();
  const { orgId, status, cursor } = (await searchParams) as Record<string, string | undefined>;
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!me.permissions.includes(PAYMENTS)) {
    return (
      <>
        <PageTitle title={t("admin.nav.vendorBookings")} />
        <Empty>{t("admin.vendorBookings.noAccess", { permission: PAYMENTS })}</Empty>
      </>
    );
  }
  const current = VENDOR_BOOKING_STATES.find((s) => s === status);
  const result = unwrap(
    await api.GET("/v1/admin/vendor-bookings", {
      params: { query: { orgId: orgId || undefined, status: current, cursor } },
    }),
  );
  const path = adminPath("/vendor-bookings");
  const vendorName = orgId ? result.items[0]?.vendorName : undefined;
  return (
    <>
      <PageTitle
        title={
          vendorName
            ? t("admin.vendorBookings.forVendor", { name: vendorName })
            : t("admin.nav.vendorBookings")
        }
        subtitle={t("admin.vendorBookings.subtitle")}
      />
      {orgId && (
        <p className="bv-type-body -mt-4 mb-4 flex flex-wrap gap-4">
          <Link
            href={adminPath(`/vendors/${orgId}`)}
            className="inline-flex min-h-12 items-center text-primary hover:underline"
          >
            {vendorName ?? t("admin.vendors.col.vendor")}
          </Link>
          <Link
            href={withParams(path, { status: current })}
            className="inline-flex min-h-12 items-center text-primary hover:underline"
          >
            {t("admin.vendorBookings.allVendors")}
          </Link>
        </p>
      )}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {[undefined, ...VENDOR_BOOKING_STATES].map((s) => (
          <Link
            key={s ?? "ALL"}
            href={withParams(path, { orgId, status: s })}
            className={tabClass(current === s)}
          >
            {s ? statusText(t, s) : t("admin.vendorBookings.tab.ALL")}
          </Link>
        ))}
      </nav>
      {result.items.length === 0 ? (
        <Empty>{t("admin.vendorBookings.none")}</Empty>
      ) : (
        <Table
          stack
          head={[
            t("admin.vendorBookings.col.event"),
            t("admin.vendors.col.vendor"),
            t("admin.vendorBookings.col.customer"),
            t("admin.vendorBookings.col.total"),
            t("admin.vendorBookings.col.deposit"),
            t("admin.col.status"),
          ]}
        >
          {result.items.map((b) => (
            <tr key={b.id}>
              <Cell>
                <Link
                  href={adminPath(`/vendor-bookings/${b.id}`)}
                  className="font-semibold text-primary hover:underline"
                >
                  {/* A narrow column breaks between the two calendars, never inside a date. */}
                  {dualDayLine(b.eventOn, language)
                    .split(" · ")
                    .map((day) => day.replaceAll(" ", "\u00a0"))
                    .join(" · ")}
                </Link>
                <p className="bv-type-caption font-normal text-fg-muted">
                  {b.orderNumber} · {b.marketCode}
                </p>
              </Cell>
              <Cell label={t("admin.vendors.col.vendor")}>{b.vendorName}</Cell>
              <Cell label={t("admin.vendorBookings.col.customer")}>
                {b.customerName ?? t("admin.vendorBookings.noName")}
              </Cell>
              <Cell label={t("admin.vendorBookings.col.total")}>{amount(b.total, language)}</Cell>
              <Cell label={t("admin.vendorBookings.col.deposit")}>
                {amount(b.deposit, language)}
              </Cell>
              <Cell label={t("admin.col.status")}>
                <Badge status={b.status} />
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          result.page.nextCursor
            ? withParams(path, { orgId, status: current, cursor: result.page.nextCursor })
            : null
        }
      />
    </>
  );
}
