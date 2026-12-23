import Link from "next/link";
import { Badge, Cell, Empty, NextPage, PageTitle, Table, withParams } from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { PEOPLE_PERMISSIONS } from "@/lib/ops/people";
import { problemText, staffApi, unwrap } from "@/lib/ops/session";

/** Finding a person for support: masked contact details, audited, at least four characters. */
export default async function PeoplePage({ searchParams }: PageProps<"/ops-console/people">) {
  const { q, cursor } = (await searchParams) as { q?: string; cursor?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!PEOPLE_PERMISSIONS.some((p) => me.permissions.includes(p))) {
    return (
      <>
        <PageTitle title={t("admin.people.title")} />
        <Empty>{t("admin.noAccess", { permission: PEOPLE_PERMISSIONS.join(" / ") })}</Empty>
      </>
    );
  }
  const query = q?.trim();
  const searched = query
    ? await api.GET("/v1/admin/users", { params: { query: { q: query, cursor } } })
    : null;
  if (searched?.response.status === 401) unwrap(searched);
  const result = searched?.data;
  return (
    <>
      <PageTitle title={t("admin.people.title")} subtitle={t("admin.people.subtitle")} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <label className="sr-only" htmlFor="people-q">
          {t("admin.people.searchLabel")}
        </label>
        <input
          id="people-q"
          name="q"
          defaultValue={q}
          placeholder={t("admin.people.placeholder")}
          className="min-h-12 w-full max-w-md rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <button className="min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90">
          {t("admin.people.search")}
        </button>
      </form>
      <p className="mb-4 bv-type-caption text-fg-muted">{t("admin.people.audited")}</p>
      {searched && !result && (
        <p role="alert" className="mb-4 bv-type-label text-danger">
          {problemText(searched.error, t("admin.people.failed"))}
        </p>
      )}
      {result &&
        (result.items.length === 0 ? (
          <Empty>{t("admin.people.none")}</Empty>
        ) : (
          <Table
            head={[
              t("admin.people.col.name"),
              t("admin.people.col.phone"),
              t("admin.people.col.email"),
              t("admin.people.col.status"),
              t("admin.people.col.sessions"),
              t("admin.people.col.lastSignIn"),
            ]}
          >
            {result.items.map((u) => (
              <tr key={u.id}>
                <Cell>
                  <Link
                    href={adminPath(`/people/${u.id}`)}
                    className="inline-flex min-h-12 items-center text-primary hover:underline"
                  >
                    {u.displayName ?? t("admin.people.unnamed")}
                  </Link>
                  {u.isStaff && (
                    <span className="ms-2 bv-type-caption text-fg-muted">
                      {t("admin.people.staff")}
                    </span>
                  )}
                </Cell>
                <Cell>{u.phone ?? "—"}</Cell>
                <Cell>{u.email ?? "—"}</Cell>
                <Cell>
                  <Badge status={u.status} />
                </Cell>
                <Cell>{u.activeSessions}</Cell>
                <Cell>
                  <Stamp value={u.lastLoginAt} language={language} />
                </Cell>
              </tr>
            ))}
          </Table>
        ))}
      <NextPage
        href={
          result?.page.nextCursor
            ? withParams(adminPath("/people"), { q: query, cursor: result.page.nextCursor })
            : null
        }
      />
    </>
  );
}
