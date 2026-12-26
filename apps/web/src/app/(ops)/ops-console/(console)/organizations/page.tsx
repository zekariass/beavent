import Link from "next/link";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  SearchForm,
  Table,
  withParams,
} from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { codeText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

export default async function OrganizationsPage({
  searchParams,
}: PageProps<"/ops-console/organizations">) {
  const { language, t } = await adminT();
  const { q, cursor } = (await searchParams) as { q?: string; cursor?: string };
  const result = unwrap(
    await (await staffApi()).GET("/v1/admin/orgs", { params: { query: { q, cursor } } }),
  );
  return (
    <>
      <PageTitle title={t("admin.nav.organizations")} subtitle={t("admin.orgs.subtitle")} />
      <SearchForm name="q" value={q} placeholder={t("admin.orgs.searchPlaceholder")} />
      {result.items.length === 0 ? (
        <Empty>{t("admin.orgs.none")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.name"),
            t("admin.col.kind"),
            t("admin.col.status"),
            t("admin.col.verification"),
            t("admin.col.market"),
            t("admin.col.created"),
          ]}
          stack
        >
          {result.items.map((o) => (
            <tr key={o.id}>
              <Cell>
                <Link
                  href={adminPath(`/organizations/${o.id}`)}
                  className="font-semibold text-primary hover:underline"
                >
                  {o.displayName}
                </Link>
                <p className="bv-type-caption text-fg-muted">{o.slug}</p>
              </Cell>
              <Cell label={t("admin.col.kind")}>{codeText(t, "orgKind", o.kind)}</Cell>
              <Cell label={t("admin.col.status")}>
                <Badge status={o.status} />
              </Cell>
              <Cell label={t("admin.col.verification")}>
                <Badge status={o.verificationStatus} />
              </Cell>
              <Cell label={t("admin.col.market")}>{o.marketCode}</Cell>
              <Cell label={t("admin.col.created")}>
                <Stamp value={o.createdAt} language={language} />
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          result.page.nextCursor
            ? withParams(adminPath("/organizations"), { q, cursor: result.page.nextCursor })
            : null
        }
      />
    </>
  );
}
