import Link from "next/link";
import {
  Badge,
  Empty,
  NextPage,
  PageTitle,
  formatInstant,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm } from "./DecisionForm";

const statuses = [
  ["PENDING_REVIEW", "Waiting"],
  ["LISTED", "Listed"],
  ["DELISTED", "Taken off"],
  ["HIDDEN", "Not listed"],
] as const;

export default async function MarketplacePage({
  searchParams,
}: PageProps<"/ops-console/marketplace">) {
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const current = statuses.find(([s]) => s === status)?.[0] ?? "PENDING_REVIEW";
  const api = await staffApi();
  const [queue, me] = await Promise.all([
    api.GET("/v1/admin/marketplace-listings", { params: { query: { status: current, cursor } } }),
    api.GET("/v1/admin/me"),
  ]);
  const listings = unwrap(queue);
  const canDecide = unwrap(me).permissions.includes("admin.marketplace.review");
  return (
    <>
      <PageTitle
        title="Marketplace"
        subtitle="Which businesses people can find in search. Listing a business makes it findable at once; it keeps its own booking link either way."
      />
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {statuses.map(([s, label]) => (
          <Link
            key={s}
            href={withParams(adminPath("/marketplace"), { status: s })}
            className={tabClass(current === s)}
          >
            {label}
          </Link>
        ))}
      </nav>
      {listings.items.length === 0 ? (
        <Empty>Nothing here.</Empty>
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
                Business: <Badge status={l.organizationStatus} /> · {l.locations}{" "}
                {l.locations === 1 ? "location" : "locations"} · {l.marketCode} · {l.services}{" "}
                services people can book online
                {l.changedAt ? ` · Changed ${formatInstant(l.changedAt)}` : ""}
              </p>
              {l.note && <p className="bv-type-body">Last reason: {l.note}</p>}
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
