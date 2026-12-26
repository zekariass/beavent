import Link from "next/link";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Pill,
  Table,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminPath } from "@/lib/admin-path";
import { Stamp } from "@/components/ops/Stamp";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm, RevealForm } from "./ReviewForms";

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
/** The account holder as typed is not the registered business name (a hint for the reviewer, not a decision). */
const mismatch = (a: { accountName: string; legalEntityName: string }) =>
  norm(a.accountName) !== norm(a.legalEntityName);

const statuses = ["PENDING", "VERIFIED", "FAILED"] as const;

export default async function PayoutAccountsPage({
  searchParams,
}: PageProps<"/ops-console/payout-accounts">) {
  const { language, t } = await adminT();
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const current = statuses.find((s) => s === status) ?? "PENDING";
  const api = await staffApi();
  const [queue, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/payout-accounts", { params: { query: { status: current, cursor } } }),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const accounts = unwrap(queue);
  const canDecide = unwrap(me).permissions.includes("admin.payouts.approve");
  return (
    <>
      <PageTitle title={t("admin.nav.payoutAccounts")} subtitle={t("admin.pa.subtitle")} />
      {!confirmed && canDecide && <ConfirmPanel what={t("admin.pa.stepUpWhat")} />}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {statuses.map((s) => (
          <Link
            key={s}
            href={withParams(adminPath("/payout-accounts"), { status: s })}
            className={tabClass(current === s)}
          >
            {t(`admin.pa.tab.${s}`)}
          </Link>
        ))}
      </nav>
      {accounts.items.length === 0 ? (
        <Empty>{t("admin.empty.nothing")}</Empty>
      ) : (
        <>
          <Table
            head={[
              t("admin.col.organization"),
              t("admin.pa.col.account"),
              t("admin.pa.col.holder"),
              t("admin.col.status"),
              t("admin.pa.col.added"),
            ]}
            stack
          >
            {accounts.items.map((a) => (
              <tr key={a.id}>
                <Cell>
                  <Link href={adminPath(`/organizations/${a.orgId}`)} className="hover:underline">
                    {a.organization}
                  </Link>
                </Cell>
                <Cell label={t("admin.pa.col.account")}>
                  <span className="text-fg-muted">
                    {a.institutionName} · {a.accountNumberMasked}
                  </span>
                </Cell>
                <Cell label={t("admin.pa.col.holder")}>
                  <span className="text-fg-muted">{a.accountName}</span>
                </Cell>
                <Cell label={t("admin.col.status")}>
                  {mismatch(a) ? (
                    <Pill tone="red">{t("admin.pa.mismatch")}</Pill>
                  ) : (
                    <Badge status={a.status} />
                  )}
                </Cell>
                <Cell label={t("admin.pa.col.added")}>
                  <span className="text-fg-muted">
                    <Stamp value={a.createdAt} language={language} />
                  </span>
                </Cell>
              </tr>
            ))}
          </Table>
          {confirmed && canDecide && (
            <div className="mt-6 flex flex-col gap-4">
              {accounts.items.map((a) => (
                <section
                  key={a.id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-surface-raised p-6"
                >
                  <h2 className="bv-type-title2">
                    {mismatch(a)
                      ? t("admin.pa.mismatchHeading", { name: a.organization })
                      : a.organization}
                  </h2>
                  <p className="bv-type-body text-fg-muted">
                    {t("admin.pa.detail", {
                      holder: a.accountName,
                      business: a.legalEntityName,
                      entityStatus: statusText(t, a.legalEntityStatus),
                      orgStatus: statusText(t, a.organizationStatus),
                    })}
                    {a.decisionNote ? t("admin.pa.note", { note: a.decisionNote }) : ""}
                  </p>
                  <div className="grid gap-6 md:grid-cols-2">
                    <RevealForm accountId={a.id} />
                    {a.status === "PENDING" && <DecisionForm accountId={a.id} />}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      <NextPage
        href={
          accounts.page.nextCursor
            ? withParams(adminPath("/payout-accounts"), {
                status: current,
                cursor: accounts.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
