import Link from "next/link";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  SearchForm,
  Table,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { publicApi, staffApi, unwrap } from "@/lib/ops/session";
import { StatusForm, VenueForm, type AreaOption } from "./VenueForms";

const PERMISSION = "admin.content.manage";

/** Regions and, under each, their sub-areas, per market code (for the area picker). */
async function loadAreas(markets: { code: string; countryCode: string }[]) {
  const api = publicApi();
  const areas: Record<string, AreaOption[]> = {};
  for (const m of markets) {
    const top = await api
      .GET("/v1/ref/admin-areas", { params: { query: { countryCode: m.countryCode } } })
      .then((r) => r.data?.items ?? [])
      .catch(() => []);
    const children = await Promise.all(
      top.map((t) =>
        api
          .GET("/v1/ref/admin-areas", {
            params: { query: { countryCode: m.countryCode, parentId: t.id } },
          })
          .then((r) => r.data?.items ?? [])
          .catch(() => []),
      ),
    );
    areas[m.code] = [
      ...top.map((t) => ({ id: t.id, label: t.name })),
      ...children.flat().map((c) => ({ id: c.id, label: c.name })),
    ];
  }
  return areas;
}

export default async function VenuesPage({ searchParams }: PageProps<"/ops-console/venues">) {
  const { q, status, cursor } = (await searchParams) as {
    q?: string;
    status?: string;
    cursor?: string;
  };
  const archived = status === "ARCHIVED";
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!me.permissions.includes(PERMISSION)) {
    return (
      <>
        <PageTitle title="Shared venues" />
        <Empty>Your staff role does not manage venues ({PERMISSION}).</Empty>
      </>
    );
  }
  const [result, marketList] = await Promise.all([
    api.GET("/v1/admin/venues", {
      params: { query: { q, cursor, status: archived ? "ARCHIVED" : "ACTIVE" } },
    }),
    publicApi().GET("/v1/ref/markets"),
  ]);
  const venues = unwrap(result);
  const allMarkets = unwrap(marketList).items;
  const mine = me.roles.some((r) => !r.marketCode)
    ? allMarkets
    : allMarkets.filter((m) => me.roles.some((r) => r.marketCode === m.code));
  const areas = await loadAreas(mine);
  const codes = mine.map((m) => m.code);
  const tab = (label: string, value?: string) => (
    <Link
      href={withParams(adminPath("/venues"), { q, status: value })}
      aria-current={(value === "ARCHIVED") === archived ? "page" : undefined}
      className={tabClass((value === "ARCHIVED") === archived)}
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageTitle
        title="Shared venues"
        subtitle="Places many organizers can pick for their events. Events keep a link to the venue, so a correction shows on every event held there; archiving only takes it off the picker."
      />
      <details className="mb-6 rounded-xl border border-border bg-surface-raised p-6">
        <summary className="bv-type-label-strong cursor-pointer text-primary">Add a venue</summary>
        <div className="mt-4">
          <VenueForm markets={codes} areas={areas} />
        </div>
      </details>
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {tab("Active")}
        {tab("Archived", "ARCHIVED")}
      </nav>
      <SearchForm name="q" value={q} placeholder="Name, landmark, city or address" />
      {venues.items.length === 0 ? (
        <Empty>
          {q ? "No venue matches." : archived ? "No archived venues." : "No venues yet."}
        </Empty>
      ) : (
        <Table head={["Venue", "Where", "Capacity", "Market", "Live events", "Status", ""]}>
          {venues.items.map((v) => (
            <tr key={v.id}>
              <Cell>
                <p>{v.name.en ?? v.name.am}</p>
                {v.name.en && v.name.am ? (
                  <p lang="am" className="bv-type-caption font-normal text-fg-muted">
                    {v.name.am}
                  </p>
                ) : null}
              </Cell>
              <Cell>
                <p>{v.landmark.en ?? v.landmark.am ?? v.addressLine}</p>
                <p className="bv-type-caption font-normal text-fg-muted">
                  {[v.areaName, v.city].filter(Boolean).join(" · ")}
                </p>
              </Cell>
              <Cell>{v.capacity ?? "—"}</Cell>
              <Cell>{v.marketCode}</Cell>
              <Cell>{v.liveEvents}</Cell>
              <Cell>
                <Badge status={v.status} />
              </Cell>
              <Cell>
                <details>
                  <summary className="bv-type-label-strong cursor-pointer text-primary">
                    {archived ? "Restore" : "Edit"}
                  </summary>
                  <div className="mt-3 flex flex-col gap-6">
                    {archived ? (
                      <StatusForm venueId={v.id} action="restore" />
                    ) : (
                      <>
                        <VenueForm
                          venueId={v.id}
                          markets={codes}
                          areas={areas}
                          liveEvents={v.liveEvents}
                          initial={{
                            marketCode: v.marketCode,
                            name: v.name,
                            landmark: v.landmark,
                            accessibility: v.accessibility,
                            addressLine: v.addressLine,
                            city: v.city,
                            areaId: v.areaId,
                            latitude: v.latitude,
                            longitude: v.longitude,
                            capacity: v.capacity,
                          }}
                        />
                        <StatusForm venueId={v.id} action="archive" />
                      </>
                    )}
                  </div>
                </details>
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          venues.page.nextCursor
            ? withParams(adminPath("/venues"), { q, status, cursor: venues.page.nextCursor })
            : null
        }
      />
    </>
  );
}
