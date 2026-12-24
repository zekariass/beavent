import type { MessageKey } from "@beavent/i18n";
import { ActionDialog, ReasonField } from "@/components/ops/ActionDialog";
import { Stamp } from "@/components/ops/Stamp";
import { Cell, Empty, NextPage, PageTitle, Pill, Table, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { PEOPLE_PERMISSIONS } from "@/lib/ops/people";
import { staffApi, unwrap } from "@/lib/ops/session";
import { retryRequest } from "./actions";

const KINDS = ["ACCESS", "ERASURE"] as const;
const STATUSES = [
  "RECEIVED",
  "IN_PROGRESS",
  "SCHEDULED",
  "POSTPONED",
  "FAILED",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
  "REJECTED",
] as const;
const MANAGE = "admin.users.manage";

const tone = (status: string) =>
  status === "FAILED"
    ? "red"
    : status === "POSTPONED" || status === "SCHEDULED"
      ? "amber"
      : status === "COMPLETED"
        ? "green"
        : "grey";

/** Downloads and deletions people asked for (B6): masked, each look audited; a failed one can be tried again. */
export default async function PrivacyRequestsPage({
  searchParams,
}: PageProps<"/ops-console/privacy">) {
  const { kind, status, cursor, done } = (await searchParams) as {
    kind?: string;
    status?: string;
    cursor?: string;
    done?: string;
  };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!PEOPLE_PERMISSIONS.some((p) => me.permissions.includes(p))) {
    return (
      <>
        <PageTitle title={t("admin.privacy.title")} />
        <Empty>{t("admin.privacy.forbidden")}</Empty>
      </>
    );
  }
  const canRetry = me.permissions.includes(MANAGE);
  const kindFilter = KINDS.find((k) => k === kind);
  const statusFilter = STATUSES.find((s) => s === status);
  const list = await api.GET("/v1/admin/privacy-requests", {
    params: { query: { kind: kindFilter, status: statusFilter, cursor } },
  });
  if (list.response.status === 401) unwrap(list);
  const result = list.data;
  const label = (prefix: string, code: string) => {
    const key = `admin.privacy.${prefix}.${code}` as MessageKey;
    const text = t(key);
    return text === key ? code : text;
  };
  const select =
    "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 text-fg outline-none focus:border-primary focus:ring-1 focus:ring-primary";
  return (
    <>
      <PageTitle title={t("admin.privacy.title")} subtitle={t("admin.privacy.intro")} />
      {done === "retried" ? (
        <p role="status" className="mb-4 bv-type-label text-success">
          {t("admin.privacy.retried")}
        </p>
      ) : null}
      <form method="get" className="mb-6 flex flex-wrap items-end gap-3">
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.privacy.filter.kind")}
          <select name="kind" defaultValue={kindFilter ?? ""} className={select}>
            <option value="">{t("admin.privacy.filter.all")}</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {label("kind", k)}
              </option>
            ))}
          </select>
        </label>
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.privacy.filter.status")}
          <select name="status" defaultValue={statusFilter ?? ""} className={select}>
            <option value="">{t("admin.privacy.filter.all")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {label("status", s)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold text-fg hover:bg-surface"
        >
          {t("admin.privacy.filter.apply")}
        </button>
      </form>
      {!result ? (
        <p role="alert" className="bv-type-label text-danger">
          {t("admin.privacy.loadError")}
        </p>
      ) : result.items.length === 0 ? (
        <Empty>{t("admin.privacy.empty")}</Empty>
      ) : (
        <Table
          stack
          head={[
            t("admin.privacy.col.person"),
            t("admin.privacy.col.kind"),
            t("admin.privacy.col.status"),
            t("admin.privacy.col.requested"),
            t("admin.privacy.col.due"),
            t("admin.privacy.col.attempts"),
            t("admin.privacy.col.problem"),
          ]}
        >
          {result.items.map((r) => (
            <tr key={r.id}>
              <Cell>
                {r.accountStatus === "CLOSED" && !r.phone && !r.email ? (
                  <span className="text-fg-muted">{t("admin.privacy.erased")}</span>
                ) : (
                  <span>
                    {r.phone ?? r.email ?? "—"}
                    {r.phone && r.email ? (
                      <span className="bv-type-caption block text-fg-muted">{r.email}</span>
                    ) : null}
                  </span>
                )}
                {r.countryCode ? (
                  <span className="bv-type-caption block text-fg-muted">{r.countryCode}</span>
                ) : null}
              </Cell>
              <Cell label={t("admin.privacy.col.kind")}>{label("kind", r.kind)}</Cell>
              <Cell label={t("admin.privacy.col.status")}>
                <Pill tone={tone(r.status)} title={r.status}>
                  {label("status", r.status)}
                </Pill>
                {r.blockers?.length ? (
                  <span className="bv-type-caption mt-1 block text-fg-muted">
                    {t("admin.privacy.blockers", { list: r.blockers.join(", ") })}
                  </span>
                ) : null}
              </Cell>
              <Cell label={t("admin.privacy.col.requested")}>
                <Stamp value={r.requestedAt} language={language} />
              </Cell>
              <Cell label={t("admin.privacy.col.due")}>
                <Stamp value={r.scheduledFor ?? r.dueAt} language={language} />
              </Cell>
              <Cell label={t("admin.privacy.col.attempts")}>{r.attempts}</Cell>
              <Cell label={t("admin.privacy.col.problem")}>
                {r.lastError ? (
                  <code className="bv-type-caption break-all text-fg-muted">{r.lastError}</code>
                ) : (
                  "—"
                )}
                {r.status === "FAILED" && canRetry ? (
                  <div className="mt-2">
                    <ActionDialog
                      trigger={t("admin.privacy.retry")}
                      title={t("admin.privacy.retryTitle")}
                      description={t("admin.privacy.retryBody")}
                      submitLabel={t("admin.privacy.retry")}
                      cancelLabel={t("admin.cancel")}
                      action={retryRequest.bind(null, r.id)}
                    >
                      <ReasonField
                        label={t("admin.privacy.reason")}
                        hint={t("admin.privacy.reasonHint")}
                      />
                    </ActionDialog>
                  </div>
                ) : null}
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          result?.page.nextCursor
            ? withParams(adminPath("/privacy"), {
                kind: kindFilter,
                status: statusFilter,
                cursor: result.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
