import Link from "next/link";
import { Cell, Empty, NextPage, PageTitle, Table, tabClass, withParams } from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { codeText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

export default async function AuditPage({ searchParams }: PageProps<"/ops-console/audit">) {
  const { language, t } = await adminT();
  const { orgId, scope, action, cursor } = (await searchParams) as {
    orgId?: string;
    scope?: string;
    action?: string;
    cursor?: string;
  };
  // "Platform" is the rows that belong to no organization (venue merges, staff roles, market settings).
  const platform = scope === "platform";
  const response = await (
    await staffApi()
  ).GET("/v1/admin/audit-log", {
    params: {
      query: platform ? { platform: true, action, cursor } : { orgId, action, cursor },
    },
  });
  // Staff limited to some markets cannot list every organization at once: say what to do instead of failing.
  const chooseFirst = !platform && !orgId && response.response.status === 400;
  const result = chooseFirst ? null : unwrap(response);
  return (
    <>
      <PageTitle title={t("admin.nav.audit")} subtitle={t("admin.auditLog.subtitle")} />
      <nav
        aria-label={t("admin.auditLog.scope")}
        className="mb-4 flex gap-1 border-b border-border"
      >
        <Link
          href={adminPath("/audit")}
          aria-current={platform ? undefined : "page"}
          className={tabClass(!platform)}
        >
          {t("admin.auditLog.organizations")}
        </Link>
        <Link
          href={withParams(adminPath("/audit"), { scope: "platform" })}
          aria-current={platform ? "page" : undefined}
          className={tabClass(platform)}
        >
          {t("admin.auditLog.platform")}
        </Link>
      </nav>
      {platform && (
        <p className="bv-type-body mb-4 max-w-3xl text-fg-muted">
          {t("admin.auditLog.platformHint")}
        </p>
      )}
      <form key={platform ? "platform" : "org"} className="mb-4 flex flex-wrap gap-2">
        {platform ? (
          <input type="hidden" name="scope" value="platform" />
        ) : (
          <input
            name="orgId"
            defaultValue={orgId}
            placeholder={t("admin.auditLog.orgPlaceholder")}
            className="bv-type-body min-h-12 w-80 max-w-full rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          />
        )}
        <input
          name="action"
          defaultValue={action}
          placeholder={t("admin.auditLog.actionPlaceholder")}
          className="bv-type-body min-h-12 w-80 max-w-full rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <button className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90">
          {t("admin.auditLog.filter")}
        </button>
      </form>
      {result === null ? (
        <Empty>{t("admin.auditLog.chooseOrg")}</Empty>
      ) : result.items.length === 0 ? (
        <Empty>{t("admin.auditLog.none")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.when"),
            t("admin.col.actor"),
            t("admin.col.action"),
            t("admin.col.target"),
            t("admin.col.change"),
            t("admin.col.reason"),
          ]}
          stack
        >
          {result.items.map((a) => (
            <tr key={a.id}>
              <Cell>
                {/* Two lines that never break, so a long Ethiopian date does not squeeze into a narrow column. */}
                <div className="md:whitespace-nowrap">
                  <Stamp value={a.occurredAt} language={language} />
                </div>
              </Cell>
              <Cell label={t("admin.col.actor")}>
                <div className="min-w-0">
                  {codeText(t, "actor", a.actorKind)}
                  <p className="bv-type-caption text-fg-muted">{a.actorUserId ?? ""}</p>
                </div>
              </Cell>
              <Cell label={t("admin.col.action")}>
                <span className="min-w-0 font-mono max-md:break-all">{a.action}</span>
              </Cell>
              <Cell label={t("admin.col.target")}>
                <div className="min-w-0">
                  {a.targetType}
                  <p className="bv-type-caption text-fg-muted">{a.targetId}</p>
                </div>
              </Cell>
              <Cell label={t("admin.col.change")}>
                <code className="bv-type-caption min-w-0 break-all md:inline-block md:min-w-48">
                  {a.before ? JSON.stringify(a.before) : ""}{" "}
                  {a.after ? `→ ${JSON.stringify(a.after)}` : ""}
                </code>
              </Cell>
              <Cell label={t("admin.col.reason")}>{a.reason ?? "—"}</Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          result?.page.nextCursor
            ? withParams(adminPath("/audit"), {
                ...(platform ? { scope: "platform" } : { orgId }),
                action,
                cursor: result.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
