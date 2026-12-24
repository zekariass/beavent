import Link from "next/link";
import { Badge, Empty, NextPage, PageTitle, tabClass, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import type { MessageKey } from "@beavent/i18n";
import { Stamp } from "@/components/ops/Stamp";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm } from "./DecisionForm";

const statuses = ["REPORTED", "HIDDEN", "ALL"] as const;
const subjects = ["PLACE", "EVENT", "VENDOR"] as const;

export default async function ReviewsPage({ searchParams }: PageProps<"/ops-console/reviews">) {
  const { language, t } = await adminT();
  const reportReason = (code: string) => {
    const key = `admin.reviews.reportReason.${code}` as MessageKey;
    return t(key) === key ? code : t(key);
  };
  const { status, subject, orgId, cursor } = (await searchParams) as Record<
    string,
    string | undefined
  >;
  const current = statuses.find((s) => s === status) ?? "REPORTED";
  const about = subjects.find((s) => s === subject);
  const keep = { subject: about, orgId };
  const api = await staffApi();
  const [queue, me] = await Promise.all([
    api.GET("/v1/admin/reviews", {
      params: { query: { status: current, subject: about, orgId, cursor } },
    }),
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
            href={withParams(adminPath("/reviews"), { status: s, ...keep })}
            className={tabClass(current === s)}
          >
            {t(`admin.reviews.tab.${s}`)}
          </Link>
        ))}
      </nav>
      <form method="get" className="mb-6 flex flex-wrap items-end gap-3">
        <input type="hidden" name="status" value={current} />
        {orgId && <input type="hidden" name="orgId" value={orgId} />}
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.reviews.subjectLabel")}
          <select
            name="subject"
            defaultValue={about ?? ""}
            className="min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 text-fg outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          >
            {[undefined, ...subjects].map((s) => (
              <option key={s ?? "ALL"} value={s ?? ""}>
                {t(`admin.reviews.subject.${s ?? "ALL"}`)}
              </option>
            ))}
          </select>
        </label>
        <button className="inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold text-fg hover:bg-surface">
          {t("admin.vendors.filter.apply")}
        </button>
      </form>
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
                    <Link
                      href={adminPath(
                        r.subject === "VENDOR"
                          ? `/vendors/${r.orgId}`
                          : `/organizations/${r.orgId}`,
                      )}
                      className="hover:underline"
                    >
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
                ...keep,
                cursor: reviews.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
