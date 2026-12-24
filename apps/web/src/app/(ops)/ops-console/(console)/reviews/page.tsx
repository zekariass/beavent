import Link from "next/link";
import { Badge, Empty, NextPage, PageTitle, tabClass, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import type { MessageKey } from "@beavent/i18n";
import { Stamp } from "@/components/ops/Stamp";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm } from "./DecisionForm";

const statuses = ["REPORTED", "HIDDEN"] as const;

export default async function ReviewsPage({ searchParams }: PageProps<"/ops-console/reviews">) {
  const { language, t } = await adminT();
  const reportReason = (code: string) => {
    const key = `admin.reviews.reportReason.${code}` as MessageKey;
    return t(key) === key ? code : t(key);
  };
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const current = statuses.find((s) => s === status) ?? "REPORTED";
  const api = await staffApi();
  const [queue, me] = await Promise.all([
    api.GET("/v1/admin/reviews", { params: { query: { status: current, cursor } } }),
    api.GET("/v1/admin/me"),
  ]);
  const reviews = unwrap(queue);
  const canDecide = unwrap(me).permissions.includes("admin.moderation");
  return (
    <>
      <PageTitle title={t("admin.nav.reviews")} subtitle={t("admin.reviews.subtitle")} />
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {statuses.map((s) => (
          <Link
            key={s}
            href={withParams(adminPath("/reviews"), { status: s })}
            className={tabClass(current === s)}
          >
            {t(`admin.reviews.tab.${s}`)}
          </Link>
        ))}
      </nav>
      {reviews.items.length === 0 ? (
        <Empty>{t("admin.empty.nothing")}</Empty>
      ) : (
        <ul className="flex flex-col gap-4">
          {reviews.items.map((r) => {
            const open = r.reports.filter((x) => x.status === "OPEN" || x.status === "IN_REVIEW");
            return (
              <li
                key={r.id}
                className="flex max-w-3xl flex-col gap-3 rounded-xl border border-border bg-surface-raised p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="bv-type-title2">
                    {t("admin.reviews.on", { author: r.authorName ?? t("admin.reviews.noName") })}{" "}
                    <Link href={adminPath(`/organizations/${r.orgId}`)} className="hover:underline">
                      {r.businessName}
                    </Link>
                    {r.placeName !== r.businessName ? (
                      <span className="text-fg-muted"> · {r.placeName}</span>
                    ) : null}
                  </h2>
                  <span className="bv-type-label-strong text-fg-muted">
                    {t("admin.reviews.rating", { rating: r.rating })}
                  </span>
                </div>
                {r.body ? <p className="bv-type-body whitespace-pre-line">{r.body}</p> : null}
                {r.response ? (
                  <p className="bv-type-caption border-s-2 border-border-strong ps-3 whitespace-pre-line text-fg-muted">
                    {t("admin.reviews.replied", { reply: r.response.body })}
                  </p>
                ) : null}
                <p className="bv-type-caption text-fg-muted">
                  <Stamp value={r.createdAt} language={language} /> · <Badge status={r.status} />
                  {r.reports.map((x) => (
                    <span key={x.id}>
                      {" · "}
                      {reportReason(x.reason)}
                      {x.details ? `: ${x.details}` : ""}
                    </span>
                  ))}
                </p>
                {canDecide && (
                  <DecisionForm reviewId={r.id} status={r.status} reported={open.length > 0} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <NextPage
        href={
          reviews.page.nextCursor
            ? withParams(adminPath("/reviews"), {
                status: current,
                cursor: reviews.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
