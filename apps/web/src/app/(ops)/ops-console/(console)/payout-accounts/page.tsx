import Link from "next/link";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Pill,
  Table,
  formatInstant,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminPath } from "@/lib/admin-path";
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
      <PageTitle
        title="Payout accounts"
        subtitle="Where each business is paid. Check the holder's name against the registered business and the bank's letter before approving."
      />
      {!confirmed && canDecide && <ConfirmPanel what="see a full number or decide" />}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {statuses.map((s) => (
          <Link
            key={s}
            href={withParams(adminPath("/payout-accounts"), { status: s })}
            className={tabClass(current === s)}
          >
            {s === "PENDING" ? "Waiting" : s === "VERIFIED" ? "Approved" : "Rejected"}
          </Link>
        ))}
      </nav>
      {accounts.items.length === 0 ? (
        <Empty>Nothing here.</Empty>
      ) : (
        <>
          <Table head={["Organization", "Account", "Name on the account", "Status", "Added"]}>
            {accounts.items.map((a) => (
              <tr key={a.id}>
                <Cell>
                  <Link href={adminPath(`/organizations/${a.orgId}`)} className="hover:underline">
                    {a.organization}
                  </Link>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {a.institutionName} · {a.accountNumberMasked}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">{a.accountName}</span>
                </Cell>
                <Cell>
                  {mismatch(a) ? (
                    <Pill tone="red">Name does not match</Pill>
                  ) : (
                    <Badge status={a.status} />
                  )}
                </Cell>
                <Cell>
                  <span className="text-fg-muted">{formatInstant(a.createdAt)}</span>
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
                    {a.organization}
                    {mismatch(a) ? " · name does not match" : ""}
                  </h2>
                  <p className="bv-type-body text-fg-muted">
                    Holder as typed: {a.accountName}. Registered business: {a.legalEntityName}{" "}
                    <Badge status={a.legalEntityStatus} />. Business verification:{" "}
                    <Badge status={a.organizationStatus} />.
                    {a.decisionNote ? ` Decision note: ${a.decisionNote}` : ""}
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
