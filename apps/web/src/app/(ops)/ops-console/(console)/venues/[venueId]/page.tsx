import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { dateText, venueArea, venueName, venueWhere } from "../venue-text";

const PERMISSION = "admin.content.manage";

/**
 * One shared venue: its details, what is held there, and "Merge into another venue". A venue that was merged sends
 * its link on to the venue it went into.
 */
export default async function VenuePage({
  params,
  searchParams,
}: PageProps<"/ops-console/venues/[venueId]">) {
  const { venueId } = await params;
  const { merged, from, dates, tickets } = (await searchParams) as {
    merged?: string;
    from?: string;
    dates?: string;
    tickets?: string;
  };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const back = (
    <p className="bv-type-body mb-2">
      <Link
        href={adminPath("/venues")}
        className="inline-flex min-h-12 items-center text-primary hover:underline"
      >
        {t("admin.venue.back")}
      </Link>
    </p>
  );
  if (!me.permissions.includes(PERMISSION)) {
    return (
      <>
        <PageTitle title={t("admin.nav.venues")} />
        <Empty>{t("admin.venues.noAccess", { permission: PERMISSION })}</Empty>
      </>
    );
  }
  const found = await api.GET("/v1/admin/venues/{venueId}", {
    params: { path: { venueId } },
  });
  if (found.response.status === 404) {
    return (
      <>
        {back}
        <PageTitle title={t("admin.nav.venues")} />
        <Empty>{t("admin.venue.notFound")}</Empty>
      </>
    );
  }
  const venue = unwrap(found);
  if (venue.status === "MERGED" && venue.mergedIntoId) {
    redirect(adminPath(`/venues/${venue.mergedIntoId}?from=${venue.id}`));
  }
  // The venue merged into this one, for the notice after a merge or after following its old link.
  const otherId = merged ?? from;
  const other = otherId
    ? (await api.GET("/v1/admin/venues/{venueId}", { params: { path: { venueId: otherId } } })).data
    : undefined;
  const usage = unwrap(
    await api.GET("/v1/admin/venues/{venueId}/usage", { params: { path: { venueId } } }),
  );
  const name = venueName(venue, language);
  const notice =
    other && other.mergedIntoId === venue.id
      ? merged
        ? t("admin.venueMerge.done", {
            name: venueName(other, language),
            dates: Number(dates ?? 0),
            tickets: Number(tickets ?? 0),
          })
        : t("admin.venueMerge.redirected", { name: venueName(other, language) })
      : null;
  const otherLanguage = language === "am" ? "en" : "am";
  const alsoCalled = venue.name[otherLanguage];
  return (
    <>
      {back}
      <PageTitle
        title={name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={venue.status} />
            {alsoCalled && alsoCalled !== name ? (
              <span lang={otherLanguage}>{alsoCalled}</span>
            ) : null}
          </span>
        }
      />
      {notice && (
        <p role="status" className="bv-type-body mb-8 max-w-3xl rounded-lg bg-success-subtle p-4">
          {notice}
        </p>
      )}
      <section className="mb-8">
        <h2 className="bv-type-title2 mb-3">{t("admin.venue.details")}</h2>
        <dl className="bv-type-body grid max-w-3xl gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
          <dt className="text-fg-muted">{t("admin.venueMerge.row.where")}</dt>
          <dd>{venueWhere(venue, language)}</dd>
          <dt className="text-fg-muted">{t("admin.venueMerge.row.area")}</dt>
          <dd>{venueArea(venue)}</dd>
          <dt className="text-fg-muted">{t("admin.col.market")}</dt>
          <dd>{venue.marketCode}</dd>
          <dt className="text-fg-muted">{t("admin.venueMerge.row.capacity")}</dt>
          <dd>{venue.capacity ?? "—"}</dd>
        </dl>
      </section>
      <section className="mb-8">
        <h2 className="bv-type-title2 mb-3">{t("admin.venue.heldHere")}</h2>
        <dl className="bv-type-body mb-6 grid max-w-3xl grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          {(
            [
              [t("admin.venue.events"), usage.events],
              [t("admin.venue.dates"), usage.dates],
              [t("admin.venue.upcomingDates"), usage.upcomingDates],
              [t("admin.venue.tickets"), usage.ticketsIssued],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex flex-col gap-0.5">
              <dt className="bv-type-caption text-fg-muted">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        <h3 className="bv-type-label-strong mb-3">{t("admin.venue.next")}</h3>
        {usage.upcoming.length === 0 ? (
          <Empty>{t("admin.venue.noUpcoming")}</Empty>
        ) : (
          <Table head={[t("admin.venue.col.event"), t("admin.venue.col.date")]} stack>
            {usage.upcoming.map((d) => {
              const when = dateText(d.startsAt, d.timezone, language);
              return (
                <tr key={`${d.eventId}-${d.startsAt}`}>
                  <Cell>{d.title ?? t("admin.venue.untitled")}</Cell>
                  <Cell label={t("admin.venue.col.date")}>
                    <span>
                      {when.line}
                      <span className="bv-type-caption block text-fg-muted">{when.other}</span>
                    </span>
                  </Cell>
                </tr>
              );
            })}
          </Table>
        )}
      </section>
      {venue.status === "ACTIVE" ? (
        <section className="mb-8 max-w-3xl">
          <h2 className="bv-type-title2 mb-3">{t("admin.venueMerge.action")}</h2>
          <p className="bv-type-body mb-4 text-fg-muted">{t("admin.venueMerge.actionHint")}</p>
          <Link
            href={adminPath(`/venues/${venue.id}/merge`)}
            className="bv-type-label inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold hover:bg-surface"
          >
            {t("admin.venueMerge.action")}
          </Link>
        </section>
      ) : venue.status === "ARCHIVED" ? (
        <p className="bv-type-body max-w-3xl text-fg-muted">{t("admin.venueMerge.archived")}</p>
      ) : null}
    </>
  );
}
