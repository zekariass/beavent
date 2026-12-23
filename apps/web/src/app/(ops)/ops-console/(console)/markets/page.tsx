import Link from "next/link";
import { connection } from "next/server";
import { Badge, Cell, PageTitle, Table } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { publicApi, staffApi, unwrap } from "@/lib/ops/session";

const MANAGE = "admin.markets.manage";

/**
 * The markets and their switches. Staff who manage markets also get, per market, the readiness view and the
 * lifecycle (pilot, live, paused) behind a link.
 */
export default async function MarketsPage() {
  // Reads no cookies for the public list, but is live data: render per request, never at build time.
  await connection();
  const { t } = await adminT();
  const api = await staffApi();
  const [markets, me] = await Promise.all([
    publicApi().GET("/v1/ref/markets"),
    api.GET("/v1/admin/me"),
  ]);
  const list = unwrap(markets);
  const canManage = unwrap(me).permissions.includes(MANAGE);
  // The ids the readiness view needs; only for markets the staff member can manage.
  const managed = canManage ? unwrap(await api.GET("/v1/admin/markets")).items : [];
  const idOf = new Map(managed.map((m) => [m.code, m.id]));
  return (
    <>
      <PageTitle title={t("admin.markets.title")} subtitle={t("admin.markets.subtitle")} />
      <Table
        head={[
          t("admin.markets.col.market"),
          t("admin.markets.col.status"),
          t("admin.markets.col.currency"),
          t("admin.markets.col.languages"),
          t("admin.markets.col.calendar"),
          t("admin.markets.col.features"),
          t("admin.markets.col.readiness"),
        ]}
      >
        {list.items.map((m) => {
          const id = idOf.get(m.code);
          return (
            <tr key={m.code}>
              <Cell>
                {m.name} <span className="bv-type-caption text-fg-muted">{m.code}</span>
              </Cell>
              <Cell>
                <Badge status={m.status} />
              </Cell>
              <Cell>{m.currencies.map((c) => c.code).join(", ")}</Cell>
              <Cell>{m.languages.map((l) => l.code).join(", ")}</Cell>
              <Cell>{m.displayCalendar}</Cell>
              <Cell>
                {Object.entries(m.features ?? {}).map(([code, status]) => (
                  <p key={code} className="bv-type-caption">
                    {code}: {status}
                  </p>
                ))}
              </Cell>
              <Cell>
                {id ? (
                  <Link
                    href={adminPath(`/markets/${id}`)}
                    className="inline-flex min-h-12 items-center text-primary hover:underline"
                  >
                    {t("admin.markets.open")}
                  </Link>
                ) : (
                  <span className="text-fg-muted">—</span>
                )}
              </Cell>
            </tr>
          );
        })}
      </Table>
      {!canManage && (
        <p className="mt-4 bv-type-caption text-fg-muted">{t("admin.markets.noManage")}</p>
      )}
    </>
  );
}
