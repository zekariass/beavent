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
          t("admin.markets.col.currency"),
          t("admin.markets.col.timezone"),
          t("admin.markets.col.languages"),
          t("admin.markets.col.calendar"),
          t("admin.markets.col.status"),
        ]}
        stack
      >
        {list.items.map((m) => {
          const id = idOf.get(m.code);
          return (
            <tr key={m.code}>
              <Cell>
                {id ? (
                  <Link
                    href={adminPath(`/markets/${id}`)}
                    aria-label={t("admin.markets.openMarket", { market: m.name })}
                    className="text-primary hover:underline"
                  >
                    {m.name}
                  </Link>
                ) : (
                  m.name
                )}
              </Cell>
              <Cell label={t("admin.markets.col.currency")}>
                {m.currencies.map((c) => c.code).join(", ")}
              </Cell>
              <Cell label={t("admin.markets.col.timezone")}>{m.defaultTimezone}</Cell>
              <Cell label={t("admin.markets.col.languages")}>
                {m.languages.map((l) => l.code).join(", ")}
              </Cell>
              <Cell label={t("admin.markets.col.calendar")}>{m.displayCalendar}</Cell>
              <Cell label={t("admin.markets.col.status")}>
                <Badge status={m.status} />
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
