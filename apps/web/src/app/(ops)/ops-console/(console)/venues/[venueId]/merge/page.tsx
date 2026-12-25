import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import type { Language, Translate } from "@beavent/i18n";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Cell, Empty, PageTitle, SearchForm, Table, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import {
  dateText,
  venueArea,
  venueName,
  venueWhere,
  type AdminVenue,
  type VenueUsage,
} from "../../venue-text";
import { MergeForm } from "./MergeForm";

const PERMISSION = "admin.content.manage";

function Dates({ usage, language, t }: { usage: VenueUsage; language: Language; t: Translate }) {
  if (usage.upcoming.length === 0) return <>{t("admin.venue.noUpcoming")}</>;
  return (
    <ul className="flex flex-col gap-2">
      {usage.upcoming.slice(0, 3).map((d) => {
        const when = dateText(d.startsAt, d.timezone, language);
        return (
          <li key={`${d.eventId}-${d.startsAt}`}>
            <span className="block">{d.title ?? t("admin.venue.untitled")}</span>
            <span className="bv-type-caption block font-normal text-fg-muted">
              {when.line} · {when.other}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Merge a duplicate venue (docs/07 6.1): choose the venue to keep, compare the two side by side, read what the merge
 * does and that it can't be undone, confirm with a fresh code and give the reason. The result opens the kept venue.
 */
export default async function MergeVenuePage({
  params,
  searchParams,
}: PageProps<"/ops-console/venues/[venueId]/merge">) {
  const { venueId } = await params;
  const { q, into } = (await searchParams) as { q?: string; into?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const back = (
    <p className="bv-type-body mb-2">
      <Link
        href={adminPath(`/venues/${venueId}`)}
        className="inline-flex min-h-12 items-center text-primary hover:underline"
      >
        {t("admin.venueMerge.backToVenue")}
      </Link>
    </p>
  );
  if (!me.permissions.includes(PERMISSION)) {
    return (
      <>
        <PageTitle title={t("admin.venueMerge.title")} />
        <Empty>{t("admin.venues.noAccess", { permission: PERMISSION })}</Empty>
      </>
    );
  }
  const found = await api.GET("/v1/admin/venues/{venueId}", { params: { path: { venueId } } });
  if (found.response.status === 404) {
    return (
      <>
        {back}
        <PageTitle title={t("admin.venueMerge.title")} />
        <Empty>{t("admin.venue.notFound")}</Empty>
      </>
    );
  }
  const venue = unwrap(found);
  if (venue.status === "MERGED" && venue.mergedIntoId) {
    redirect(adminPath(`/venues/${venue.mergedIntoId}?from=${venue.id}`));
  }
  const name = venueName(venue, language);
  const title = (
    <PageTitle
      title={t("admin.venueMerge.title")}
      subtitle={t("admin.venueMerge.subtitle", { name })}
    />
  );
  if (venue.status !== "ACTIVE") {
    return (
      <>
        {back}
        {title}
        <Empty>{t("admin.venueMerge.archived")}</Empty>
      </>
    );
  }

  // Step 1: the venue to keep, an active one in the same market.
  const keepFound = into
    ? await api.GET("/v1/admin/venues/{venueId}", { params: { path: { venueId: into } } })
    : undefined;
  const keep = keepFound?.data;
  const keepable =
    keep &&
    keep.id !== venue.id &&
    keep.status === "ACTIVE" &&
    keep.marketCode === venue.marketCode;
  if (!keepable) {
    const list = unwrap(
      await api.GET("/v1/admin/venues", { params: { query: { q, status: "ACTIVE", limit: 50 } } }),
    );
    const others = list.items.filter((v) => v.id !== venue.id && v.marketCode === venue.marketCode);
    return (
      <>
        {back}
        {title}
        <h2 className="bv-type-title2 mb-3">{t("admin.venueMerge.pickTitle")}</h2>
        <SearchForm name="q" value={q} placeholder={t("admin.venueMerge.search")} />
        {others.length === 0 ? (
          <Empty>{q ? t("admin.venueMerge.noMatch") : t("admin.venueMerge.noOther")}</Empty>
        ) : (
          <Table
            head={[
              t("admin.venues.col.venue"),
              t("admin.venues.col.where"),
              t("admin.venues.col.live"),
              "",
            ]}
            stack
          >
            {others.map((v) => (
              <tr key={v.id}>
                <Cell>{venueName(v, language)}</Cell>
                <Cell label={t("admin.venues.col.where")}>
                  <div>
                    <p>{venueWhere(v, language)}</p>
                    <p className="bv-type-caption font-normal text-fg-muted">{venueArea(v)}</p>
                  </div>
                </Cell>
                <Cell label={t("admin.venues.col.live")}>{v.liveEvents}</Cell>
                <Cell>
                  <Link
                    href={withParams(adminPath(`/venues/${venue.id}/merge`), { into: v.id })}
                    className="bv-type-label-strong inline-flex min-h-12 items-center text-primary hover:underline"
                  >
                    {t("admin.venueMerge.choose")}
                  </Link>
                </Cell>
              </tr>
            ))}
          </Table>
        )}
      </>
    );
  }

  // Step 2: side by side, what the merge does, the code and the reason.
  const [usageDup, usageKeep, confirmed] = await Promise.all([
    api.GET("/v1/admin/venues/{venueId}/usage", { params: { path: { venueId: venue.id } } }),
    api.GET("/v1/admin/venues/{venueId}/usage", { params: { path: { venueId: keep.id } } }),
    hasStepUp(),
  ]);
  const dup = unwrap(usageDup);
  const kept = unwrap(usageKeep);
  const keptName = venueName(keep, language);
  const rows: [string, (v: AdminVenue, u: VenueUsage) => ReactNode][] = [
    [t("admin.venueMerge.row.name"), (v) => venueName(v, language)],
    [t("admin.venueMerge.row.where"), (v) => venueWhere(v, language)],
    [t("admin.venueMerge.row.area"), (v) => venueArea(v)],
    [t("admin.col.market"), (v) => v.marketCode],
    [t("admin.venueMerge.row.capacity"), (v) => v.capacity ?? "—"],
    [
      t("admin.venueMerge.row.events"),
      (_, u) =>
        t("admin.venueMerge.eventsValue", {
          events: u.events,
          dates: u.dates,
          upcoming: u.upcomingDates,
        }),
    ],
    [t("admin.venueMerge.row.upcoming"), (_, u) => <Dates usage={u} language={language} t={t} />],
    [t("admin.venueMerge.row.tickets"), (_, u) => u.ticketsIssued],
  ];
  return (
    <>
      {back}
      {title}
      <h2 className="bv-type-title2 mb-3">{t("admin.venueMerge.compareTitle")}</h2>
      <div className="mb-3">
        <Table
          head={[
            t("admin.venueMerge.col.detail"),
            t("admin.venueMerge.col.duplicate"),
            t("admin.venueMerge.col.kept"),
          ]}
          stack
        >
          {rows.map(([label, value]) => (
            <tr key={label}>
              <Cell>{label}</Cell>
              <Cell label={t("admin.venueMerge.col.duplicate")}>{value(venue, dup)}</Cell>
              <Cell label={t("admin.venueMerge.col.kept")}>{value(keep, kept)}</Cell>
            </tr>
          ))}
        </Table>
      </div>
      <p className="bv-type-body mb-8">
        <Link
          href={withParams(adminPath(`/venues/${venue.id}/merge`), { q })}
          className="inline-flex min-h-12 items-center text-primary hover:underline"
        >
          {t("admin.venueMerge.chooseAnother")}
        </Link>
      </p>
      <section
        role="note"
        aria-labelledby="merge-warning"
        className="bv-type-body mb-8 flex max-w-3xl flex-col gap-2 rounded-lg bg-danger-subtle p-5"
      >
        <h2 id="merge-warning" className="bv-type-title2">
          {t("admin.venueMerge.warningTitle")}
        </h2>
        <p>{t("admin.venueMerge.warning1", { name, kept: keptName })}</p>
        <p>{t("admin.venueMerge.warning2", { tickets: dup.ticketsIssued })}</p>
        <p>{t("admin.venueMerge.warning3", { name })}</p>
      </section>
      {confirmed ? (
        <MergeForm venueId={venue.id} intoVenueId={keep.id} />
      ) : (
        <ConfirmPanel what={t("admin.venueMerge.stepUpWhat")} />
      )}
    </>
  );
}
