import Link from "next/link";
import { PageTitle } from "@/components/ops/ui";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

/** One waiting-work row: how many (a "+" when the first page is full), where to go. */
interface Queue {
  href: string;
  title: string;
  hint: string;
  count: number;
  more: boolean;
}

const countOf = (result: {
  data?: { items: readonly unknown[]; page: { nextCursor?: string | null } };
}) =>
  result.data
    ? { count: result.data.items.length, more: Boolean(result.data.page.nextCursor) }
    : null;

/** A-01: the queues waiting for platform staff, each with its count; a queue the person cannot act on is not shown. */
export default async function OverviewPage() {
  const { t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const can = (permission: string) => me.permissions.includes(permission);
  const [kyb, payouts, refunds, marketplace, reviews] = await Promise.all([
    can("admin.kyb.review")
      ? api.GET("/v1/admin/verification-cases", { params: { query: { limit: 100 } } })
      : null,
    can("admin.payouts.approve")
      ? api.GET("/v1/admin/payouts", { params: { query: { queue: "APPROVAL" } } })
      : null,
    can("admin.payments.refund")
      ? api.GET("/v1/admin/refunds", { params: { query: { queue: "PAY" } } })
      : null,
    can("admin.marketplace.review")
      ? api.GET("/v1/admin/marketplace-listings", {
          params: { query: { status: "PENDING_REVIEW" } },
        })
      : null,
    can("admin.moderation")
      ? api.GET("/v1/admin/reviews", { params: { query: { status: "REPORTED" } } })
      : null,
  ]);
  const rows: [string, string, string, ReturnType<typeof countOf>][] = [
    ["/verification", t("admin.overview.kyb"), t("admin.overview.kybHint"), kyb && countOf(kyb)],
    [
      "/payouts",
      t("admin.overview.payouts"),
      t("admin.overview.payoutsHint"),
      payouts && countOf(payouts),
    ],
    [
      "/refunds",
      t("admin.overview.refunds"),
      t("admin.overview.refundsHint"),
      refunds && countOf(refunds),
    ],
    [
      "/marketplace",
      t("admin.overview.marketplace"),
      t("admin.overview.marketplaceHint"),
      marketplace && countOf(marketplace),
    ],
    [
      "/reviews",
      t("admin.overview.reviews"),
      t("admin.overview.reviewsHint"),
      reviews && countOf(reviews),
    ],
  ];
  const queues: Queue[] = rows.flatMap(([href, title, hint, c]) =>
    c ? [{ href: adminPath(href), title, hint, ...c }] : [],
  );
  return (
    <>
      <PageTitle title={t("admin.nav.overview")} subtitle={t("admin.overview.subtitle")} />
      {queues.length === 0 ? (
        <p className="bv-type-body text-fg-muted">
          {t("admin.overview.nothing", { permissions: me.permissions.join(", ") })}
        </p>
      ) : (
        <ul className="max-w-3xl divide-y divide-border border-y border-border">
          {queues.map((q) => (
            <li key={q.href}>
              <Link
                href={q.href}
                className="flex min-h-18 items-center gap-4 px-1 py-3 hover:bg-surface"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="bv-type-body">{q.title}</span>
                  <span className="bv-type-caption text-fg-muted">{q.hint}</span>
                </span>
                <span className="bv-type-title1 bv-numeric">
                  {q.count}
                  {q.more ? "+" : ""}
                </span>
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  className="size-5 shrink-0 fill-none stroke-fg-muted stroke-[1.75] rtl:rotate-180"
                >
                  <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
