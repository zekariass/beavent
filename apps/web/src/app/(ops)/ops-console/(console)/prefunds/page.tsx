import Link from "next/link";
import { Cell, Empty, PageTitle, SearchForm, Table, withParams } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminPath } from "@/lib/admin-path";
import { codeText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { PrefundForm } from "./PrefundForm";

/**
 * Record a pre-funding: money an organizer paid in advance for the refunds of an event it cancelled (plan 6.6). The
 * organization is picked by search; the action needs a fresh code, and the reference is kept in the audit log.
 */
export default async function PrefundsPage({ searchParams }: PageProps<"/ops-console/prefunds">) {
  const { t } = await adminT();
  const { q, orgId } = (await searchParams) as { q?: string; orgId?: string };
  const api = await staffApi();
  const [me, confirmed] = await Promise.all([api.GET("/v1/admin/me"), hasStepUp()]);
  const canAct = unwrap(me).permissions.includes("admin.payments.refund");
  const chosen = orgId
    ? unwrap(await api.GET("/v1/admin/orgs/{orgId}", { params: { path: { orgId } } })).organization
    : null;
  const found =
    q && !chosen
      ? unwrap(await api.GET("/v1/admin/orgs", { params: { query: { q, limit: 20 } } })).items
      : [];
  return (
    <>
      <PageTitle title={t("admin.prefund.title")} subtitle={t("admin.prefund.subtitle")} />
      {!canAct ? (
        <Empty>{t("admin.prefund.noAccess")}</Empty>
      ) : (
        <>
          {!confirmed && <ConfirmPanel what={t("admin.prefund.stepUpWhat")} />}
          {chosen ? (
            <section className="flex max-w-xl flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="bv-type-title2">{chosen.displayName}</h2>
                <p className="bv-type-caption text-fg-muted">
                  {chosen.slug} · {codeText(t, "orgKind", chosen.kind)} · {chosen.marketCode}
                </p>
                <Link
                  href={adminPath("/prefunds")}
                  className="bv-type-label inline-flex min-h-10 items-center text-primary hover:underline"
                >
                  {t("admin.prefund.change")}
                </Link>
              </div>
              {confirmed ? (
                <PrefundForm orgId={chosen.id} />
              ) : (
                <p className="bv-type-body text-fg-muted">{t("admin.prefund.confirmFirst")}</p>
              )}
            </section>
          ) : (
            <>
              <SearchForm name="q" value={q} placeholder={t("admin.prefund.searchPlaceholder")} />
              {q && found.length === 0 ? (
                <Empty>{t("admin.orgs.none")}</Empty>
              ) : found.length > 0 ? (
                <Table head={[t("admin.col.name"), t("admin.col.market"), ""]} stack>
                  {found.map((o) => (
                    <tr key={o.id}>
                      <Cell>
                        <span className="font-semibold">{o.displayName}</span>
                        <p className="bv-type-caption text-fg-muted">{o.slug}</p>
                      </Cell>
                      <Cell label={t("admin.col.market")}>{o.marketCode}</Cell>
                      <Cell>
                        <Link
                          href={withParams(adminPath("/prefunds"), { orgId: o.id })}
                          className="bv-type-label inline-flex min-h-10 items-center font-semibold text-primary hover:underline"
                        >
                          {t("admin.prefund.pick")}
                        </Link>
                      </Cell>
                    </tr>
                  ))}
                </Table>
              ) : (
                <Empty>{t("admin.prefund.searchFirst")}</Empty>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
