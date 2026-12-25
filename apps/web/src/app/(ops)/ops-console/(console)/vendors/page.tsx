import Link from "next/link";
import { localized } from "@beavent/i18n";
import { Cell, Empty, NextPage, PageTitle, Pill, Table, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { VENDOR_STATES, vendorStateText, vendorStateTone } from "@/lib/ops/vendors";

const RATINGS = ["4.5", "4", "3", "2"] as const;

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 text-fg outline-none focus:border-primary focus:ring-1 focus:ring-primary";

/** Event vendors in the reader's markets: who is listed, paused or suspended, where they work and how they are rated. */
export default async function VendorsPage({ searchParams }: PageProps<"/ops-console/vendors">) {
  const { language, t } = await adminT();
  const { q, category, area, state, minRating, cursor } = (await searchParams) as Record<
    string,
    string | undefined
  >;
  const currentState = VENDOR_STATES.find((s) => s === state);
  const rating = RATINGS.find((r) => r === minRating);
  const api = await staffApi();
  const [list, categories] = await Promise.all([
    api.GET("/v1/admin/vendors", {
      params: {
        query: {
          q: q || undefined,
          category: category || undefined,
          area: area || undefined,
          state: currentState,
          minRating: rating ? Number(rating) : undefined,
          cursor,
        },
      },
    }),
    api.GET("/v1/public/vendor-categories"),
  ]);
  const result = unwrap(list);
  const kinds = categories.data?.items ?? [];
  const filters = { q, category, area, state: currentState, minRating: rating };
  return (
    <>
      <PageTitle title={t("admin.nav.vendors")} subtitle={t("admin.vendors.subtitle")} />
      <form role="search" method="get" className="mb-6 flex flex-wrap items-end gap-3">
        <label className="bv-type-label flex min-w-64 flex-1 flex-col gap-2">
          {t("admin.col.name")}
          <input
            name="q"
            defaultValue={q}
            placeholder={t("admin.vendors.searchPlaceholder")}
            className={field}
          />
        </label>
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.vendors.filter.category")}
          <select name="category" defaultValue={category ?? ""} className={field}>
            <option value="">{t("admin.vendors.filter.anyCategory")}</option>
            {kinds.map((c) => (
              <option key={c.code} value={c.code}>
                {localized(c.name, language)}
              </option>
            ))}
          </select>
        </label>
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.vendors.filter.area")}
          <input name="area" defaultValue={area} className={field} />
        </label>
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.vendors.filter.state")}
          <select name="state" defaultValue={currentState ?? ""} className={field}>
            <option value="">{t("admin.vendors.filter.anyState")}</option>
            {VENDOR_STATES.map((s) => (
              <option key={s} value={s}>
                {vendorStateText(t, s)}
              </option>
            ))}
          </select>
        </label>
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.vendors.filter.minRating")}
          <select name="minRating" defaultValue={rating ?? ""} className={field}>
            <option value="">{t("admin.vendors.filter.anyRating")}</option>
            {RATINGS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <button className="inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold text-fg hover:bg-surface">
          {t("admin.vendors.filter.apply")}
        </button>
      </form>
      {result.items.length === 0 ? (
        <Empty>{t("admin.vendors.none")}</Empty>
      ) : (
        <Table
          stack
          head={[
            t("admin.vendors.col.vendor"),
            t("admin.vendors.col.categories"),
            t("admin.vendors.col.area"),
            t("admin.vendors.col.rating"),
            t("admin.vendors.col.upcoming"),
            t("admin.vendors.col.state"),
          ]}
        >
          {result.items.map((v) => (
            <tr key={v.orgId}>
              <Cell>
                <Link
                  href={adminPath(`/vendors/${v.orgId}`)}
                  className="font-semibold text-primary hover:underline"
                >
                  {v.name}
                </Link>
                <p className="bv-type-caption font-normal text-fg-muted">
                  {v.slug} · {v.marketCode}
                </p>
              </Cell>
              <Cell label={t("admin.vendors.col.categories")}>
                {v.categories.map((c) => localized(c.name, language)).join(", ") || "—"}
              </Cell>
              <Cell label={t("admin.vendors.col.area")}>
                {[v.landmark, v.area].filter(Boolean).join(", ") || "—"}
              </Cell>
              <Cell label={t("admin.vendors.col.rating")}>
                {v.rating != null && v.reviewCount > 0
                  ? t("admin.vendors.rating", {
                      rating: v.rating.toLocaleString(language, { minimumFractionDigits: 1 }),
                      count: v.reviewCount,
                    })
                  : t("admin.vendors.noRating")}
              </Cell>
              <Cell label={t("admin.vendors.col.upcoming")}>{v.upcomingBookings}</Cell>
              <Cell label={t("admin.vendors.col.state")}>
                <Pill tone={vendorStateTone(v.state)} title={v.state}>
                  {vendorStateText(t, v.state)}
                </Pill>
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          result.page.nextCursor
            ? withParams(adminPath("/vendors"), { ...filters, cursor: result.page.nextCursor })
            : null
        }
      />
    </>
  );
}
