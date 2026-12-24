import Link from "next/link";
import { Badge, Empty, NextPage, PageTitle, tabClass, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { stampText, statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm } from "./DecisionForm";

const statuses = ["PENDING_REVIEW", "LISTED", "DELISTED", "HIDDEN"] as const;

export default async function MarketplacePage({
  searchParams,
}: PageProps<"/ops-console/marketplace">) {
  const { language, t } = await adminT();
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const current = statuses.find((s) => s === status) ?? "PENDING_REVIEW";
  const api = await staffApi();
  const [queue, me] = await Promise.all([
    api.GET("/v1/admin/marketplace-listings", { params: { query: { status: current, cursor } } }),
    api.GET("/v1/admin/me"),
  ]);
  const listings = unwrap(queue);
  const canDecide = unwrap(me).permissions.includes("admin.marketplace.review");
  return (
    <>
      <PageTitle title={t("admin.market.title")} subtitle={t("admin.market.subtitle")} />
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {statuses.map((s) => (
          <Link
            key={s}
            href={withParams(adminPath("/marketplace"), { status: s })}
            className={tabClass(current === s)}
          >
            {t(`admin.market.tab.${s}`)}
          </Link>
        ))}
      </nav>
      {listings.items.length === 0 ? (
        <Empty>{t("admin.empty.nothing")}</Empty>
      ) : (
        <ul className="flex flex-col gap-4">
          {listings.items.map((l) => (
            <li
              key={l.orgId}
              className="flex max-w-3xl flex-col gap-3 rounded-xl border border-border bg-surface-raised p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="bv-type-title2">
                  <Link href={adminPath(`/organizations/${l.orgId}`)} className="hover:underline">
                    {l.organization}
                  </Link>
                </h2>
                <Badge status={l.status} />
              </div>
              <p className="bv-type-body text-fg-muted">
                {t("admin.market.line", {
                  status: statusText(t, l.organizationStatus),
                  locations: l.locations,
                  market: l.marketCode,
                  services: l.services,
                })}
                {l.changedAt
                  ? t("admin.market.changed", { when: stampText(l.changedAt, language) })
                  : ""}
              </p>
              {l.note && (
                <p className="bv-type-body">{t("admin.market.lastReason", { reason: l.note })}</p>
              )}
              {canDecide && <DecisionForm orgId={l.orgId} status={l.status} />}
            </li>
          ))}
        </ul>
      )}
      <NextPage
        href={
          listings.page.nextCursor
            ? withParams(adminPath("/marketplace"), {
                status: current,
                cursor: listings.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
