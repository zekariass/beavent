import Link from "next/link";
import { localized } from "@beavent/i18n";
import { zoned } from "@beavent/calendar";
import { localDateOf } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, publicApi, unwrap } from "@/lib/business/session";
import { deleteEvent, deleteTicketType, releaseHold, withdrawEvent } from "../actions";
import { whenText } from "../when";
import { formatPrice, toBirr, buttonClass, listClass } from "@/components/business/ui";
import { pick } from "@beavent/venue";
import { ConfirmButton } from "./DeleteDraft";
import { AttendeeList } from "./AttendeeList";
import { ManagePanel } from "./ManagePanel";
import { SalesPanel } from "./SalesPanel";
import { PatternForm } from "./PatternForm";
import { ClassForm } from "./ClassForm";
import { ClassDates } from "./ClassDates";
import { CapacityForm, HoldForm, TicketTypeForm, type TicketTypeInitial } from "./TicketForms";
import { eventKindKey } from "@/lib/event-text";
import {
  ContentForm,
  DetailsForm,
  ScheduleForm,
  SettingsForm,
  SubmitForm,
  VenueForm,
} from "./Steps";

const STEPS = ["details", "schedule", "venue", "tickets", "content", "settings", "review"] as const;
/** What an organizer does once the event is on sale (plan 6.6): the numbers, who is coming, and pause/postpone/cancel. */
const RUNNING_STEPS = ["sales", "attendees", "manage"] as const;
type Step = (typeof STEPS)[number] | (typeof RUNNING_STEPS)[number];
const RUNNING_STATUSES = [
  "PUBLISHED",
  "SALES_PAUSED",
  "POSTPONED",
  "CANCELLED",
  "COMPLETED",
  "ARCHIVED",
];

const isUpcoming = (instant: string) => Date.parse(instant) > Date.now();

const hhmm = (instant: string, zone: string) => {
  const z = zoned(instant, zone);
  return `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
};

/** One event: a step at a time (details, date, place, page content, settings, review and publish). */
export default async function EventPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/events/[eventId]">) {
  const { lang, orgId, eventId } = await params;
  const {
    step: rawStep,
    q: rawQuery,
    type: rawType,
    find: rawFind,
    date: rawDate,
    ticket: rawTicket,
    status: rawStatus,
    in: rawIn,
    cursor: rawCursor,
  } = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const query = typeof rawQuery === "string" ? rawQuery : "";
  const api = await portalApi(language);
  const event = unwrap(
    await api.GET("/v1/orgs/{orgId}/events/{eventId}", { params: { path: { orgId, eventId } } }),
  );
  const running = RUNNING_STATUSES.includes(event.status);
  const step: Step =
    STEPS.find((s) => s === rawStep) ??
    (running ? RUNNING_STEPS.find((s) => s === rawStep) : undefined) ??
    (running && rawStep === undefined ? "sales" : "details");
  const base = `/${language}/business/o/${orgId}/events/${eventId}`;
  const draft = event.status === "DRAFT";
  const title =
    event.translations[language]?.title ??
    event.translations[event.sourceLanguage]?.title ??
    t("portal.events.untitled");
  const zone = event.schedule?.timezone ?? "Africa/Addis_Ababa";
  const multiDay = event.kind === "MULTI_DAY";

  let body;
  if (step === "details") {
    const categories = unwrap(
      await publicApi(language).GET("/v1/ref/categories", { params: { query: { kind: "EVENT" } } }),
    );
    const category = categories.items.find((c) => c.id === event.categoryId);
    const tr = (l: "am" | "en") => ({
      title: event.translations[l]?.title ?? "",
      summary: event.translations[l]?.summary ?? "",
      description: event.translations[l]?.description ?? "",
    });
    body = (
      <DetailsForm
        language={language}
        orgId={orgId}
        eventId={eventId}
        initial={{ am: tr("am"), en: tr("en") }}
        categoryLabel={category ? localized(category.name, language) : event.categoryCode}
      />
    );
  } else if (
    step === "schedule" &&
    (event.kind === "RECURRING" || event.kind === "TIMED_ENTRY" || event.kind === "CLASS_SERIES")
  ) {
    const p = event.pattern;
    const timed = event.kind === "TIMED_ENTRY";
    const shown = event.occurrences.slice(0, 10);
    body = (
      <div className="flex max-w-2xl flex-col gap-8">
        <PatternForm
          language={language}
          orgId={orgId}
          eventId={eventId}
          kind={event.kind === "CLASS_SERIES" ? "RECURRING" : event.kind}
          locked={!draft}
          initial={{
            frequency: (p?.frequency as "DAILY" | "WEEKLY" | "MONTHLY") ?? "WEEKLY",
            interval: String(p?.interval ?? 1),
            weekdays: p?.weekdays ?? [],
            startsOn: p?.startsOn ?? "",
            ends: p?.until ? "until" : "count",
            until: p?.until ?? "",
            count: String(p?.count ?? 8),
            skip: p?.skip ?? [],
            startTime: p?.startTime.slice(0, 5) ?? (timed ? "10:00" : "19:00"),
            durationMinutes: String(p?.durationMinutes ?? 120),
            doorsBeforeMinutes:
              p?.doorsBeforeMinutes === undefined ? "" : String(p.doorsBeforeMinutes),
            closesAt: p?.closesAt?.slice(0, 5) ?? "18:00",
            slotMinutes: String(p?.slotMinutes ?? 30),
            timezone: p?.timezone ?? zone,
          }}
        />
        {event.occurrenceCount > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="bv-type-title2">
              {t(timed ? "portal.events.pattern.madeSlots" : "portal.events.pattern.made", {
                count: event.occurrenceCount,
              })}
            </h2>
            <p className="bv-type-label text-fg-muted">{t("portal.events.pattern.first")}</p>
            <ul className="divide-y divide-border border-y border-border">
              {shown.map((o) => (
                <li key={o.id} className="bv-type-body px-3 py-2">
                  {whenText(o.startsAt, zone, language)}
                  {o.slotLabel ? ` · ${o.slotLabel}` : ""}
                </li>
              ))}
            </ul>
            {event.occurrenceCount > shown.length ? (
              <p className="bv-type-caption text-fg-muted">
                {t("portal.events.pattern.more", { count: event.occurrenceCount - shown.length })}
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  } else if (step === "schedule") {
    const s = event.schedule;
    body = (
      <ScheduleForm
        language={language}
        orgId={orgId}
        eventId={eventId}
        multiDay={multiDay}
        locked={!draft}
        initial={{
          timezone: zone,
          startDate: s ? localDateOf(s.startsAt, zone) : "",
          startTime: s ? hhmm(s.startsAt, zone) : "",
          endDate: s ? localDateOf(s.endsAt, zone) : "",
          endTime: s ? hhmm(s.endsAt, zone) : "",
          doorsTime: s?.doorsOpenAt ? hhmm(s.doorsOpenAt, zone) : "",
          current: s ? whenText(s.startsAt, zone, language) : undefined,
        }}
      />
    );
  } else if (step === "venue" && event.kind === "CLASS_SERIES") {
    if (!event.schedule) {
      body = <p className="bv-type-body text-fg-muted">{t("events.class.needDates")}</p>;
    } else {
      const [locations, staff, resources, series] = await Promise.all([
        api
          .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
          .then(unwrap),
        api.GET("/v1/orgs/{orgId}/staff", { params: { path: { orgId } } }).then(unwrap),
        api.GET("/v1/orgs/{orgId}/resources", { params: { path: { orgId } } }).then(unwrap),
        api
          .GET("/v1/orgs/{orgId}/events/{eventId}/class", { params: { path: { orgId, eventId } } })
          .then(unwrap),
      ]);
      const roomKinds = ["ROOM", "OTHER"];
      const rooms = resources.items
        .filter((r) => r.isActive && roomKinds.includes(r.kind))
        .map((r) => ({
          id: r.id,
          name: r.name,
          locationId: r.locationId,
          capacity: r.capacity ?? undefined,
        }));
      const team = staff.items
        .filter((s) => s.status === "ACTIVE")
        .map((s) => ({ id: s.id, name: s.displayName, locationIds: s.locationIds }));
      const place = series.locationId ?? "";
      body = (
        <div className="flex flex-col gap-10">
          <ClassForm
            language={language}
            orgId={orgId}
            eventId={eventId}
            zone={zone}
            locked={!draft}
            data={{
              locations: locations.items.map((l) => ({ id: l.id, name: l.name })),
              staff: team,
              rooms,
              initial: {
                locationId: place,
                instructorId: series.instructor?.id ?? "",
                roomId: series.room?.id ?? "",
                capacity: series.capacity ? String(series.capacity) : "",
              },
            }}
          />
          {series.instructor ? (
            <ClassDates
              language={language}
              orgId={orgId}
              eventId={eventId}
              zone={zone}
              total={series.capacity}
              canChange={event.status !== "PENDING_REVIEW"}
              choices={{
                staff: team.filter((s) => s.locationIds.includes(place)),
                rooms: rooms.filter((r) => r.locationId === place),
                capacity: series.capacity,
              }}
              dates={series.dates.map((d) => ({
                id: d.occurrenceId,
                startsAt: d.startsAt,
                endsAt: d.endsAt,
                status: d.status,
                instructorId: d.instructor?.id,
                instructorName: d.instructor?.name,
                roomId: d.room?.id,
                roomName: d.room?.name,
                substitute: d.substitute,
                spotsLeft: d.spotsLeft,
                over: !isUpcoming(d.endsAt),
              }))}
            />
          ) : null}
        </div>
      );
    }
  } else if (step === "venue") {
    if (!event.schedule) {
      body = <p className="bv-type-body text-fg-muted">{t("portal.events.venue.needDate")}</p>;
    } else {
      const [locations, venues] = await Promise.all([
        api
          .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
          .then(unwrap),
        api
          .GET("/v1/orgs/{orgId}/event-venues", {
            params: { path: { orgId }, query: { q: query || undefined } },
          })
          .then(unwrap),
      ]);
      const v = event.venue;
      const reveal = v?.onlineRevealAt;
      body = (
        <div className="flex max-w-2xl flex-col gap-6">
          <form method="get" action={base} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="step" value="venue" />
            <label className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="bv-type-label">{t("portal.events.venue.search")}</span>
              <input
                name="q"
                defaultValue={query}
                maxLength={100}
                className="min-h-11 w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-base text-fg outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </label>
            <button className="inline-flex min-h-11 items-center rounded-lg bg-surface px-4 font-semibold text-fg hover:bg-surface-pressed">
              {t("portal.events.venue.search")}
            </button>
          </form>
          {query && venues.items.length === 0 ? (
            <p className="bv-type-caption text-fg-muted">{t("portal.events.venue.sharedNone")}</p>
          ) : null}
          <VenueForm
            key={query}
            language={language}
            orgId={orgId}
            eventId={eventId}
            query={query}
            locked={!draft}
            locations={locations.items.map((l) => ({ id: l.id, name: l.name }))}
            venues={venues.items}
            initial={{
              type: v?.type === "OWN_LOCATION" || v?.type === "SHARED_VENUE" ? v.type : "NONE",
              locationId: v?.locationId,
              placeId: v?.placeId,
              placeName: v?.placeName,
              online: v?.type === "ONLINE" || v?.type === "HYBRID",
              provider: v?.onlineProvider ?? "",
              linkSet: v?.onlineLinkSet ?? false,
              instructions: v?.onlineInstructions ?? "",
              revealDate: reveal ? localDateOf(reveal, zone) : "",
              revealTime: reveal ? hhmm(reveal, zone) : "",
            }}
          />
        </div>
      );
    }
  } else if (step === "tickets") {
    const [typeList, capacity, holdList] = await Promise.all([
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/ticket-types", {
          params: { path: { orgId, eventId } },
        })
        .then(unwrap),
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/capacity", { params: { path: { orgId, eventId } } })
        .then(unwrap),
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/holds", { params: { path: { orgId, eventId } } })
        .then(unwrap),
    ]);
    const types = typeList.items;
    const label = (x: { name: Record<string, string> }) => pick(x.name, language) || "—";
    const typeParam = typeof rawType === "string" ? rawType : "";
    const editing = types.find((x) => x.id === typeParam);
    const hhmmOf = (instant?: string) => (instant ? hhmm(instant, zone) : "");
    const dateOf = (instant?: string) => (instant ? localDateOf(instant, zone) : "");
    const initial: TicketTypeInitial = {
      nameEn: editing?.name.en ?? "",
      nameAm: editing?.name.am ?? "",
      descriptionEn: editing?.description.en ?? "",
      descriptionAm: editing?.description.am ?? "",
      pricing: editing?.pricing ?? "PAID",
      price:
        editing && editing.pricing !== "FREE" ? toBirr(editing.priceMinor, event.currency) : "",
      minPrice:
        editing?.minPriceMinor === undefined ? "" : toBirr(editing.minPriceMinor, event.currency),
      quantity: editing?.quantity === undefined ? "" : String(editing.quantity),
      minPerOrder: String(editing?.minPerOrder ?? 1),
      maxPerOrder: String(editing?.maxPerOrder ?? Math.min(10, event.settings.maxTicketsPerOrder)),
      salesStartDate: dateOf(editing?.salesStartAt),
      salesStartTime: hhmmOf(editing?.salesStartAt),
      salesEndDate: dateOf(editing?.salesEndAt),
      salesEndTime: hhmmOf(editing?.salesEndAt),
      releaseAfter: editing?.releaseAfterTicketTypeId ?? "",
      visibility: editing?.visibility ?? "VISIBLE",
      status: editing?.status ?? "ACTIVE",
      transferable: editing?.transferable ?? true,
      requiresAttendeeDetails: editing?.requiresAttendeeDetails ?? false,
      feeHandling: editing?.feeHandling ?? "PASS_TO_BUYER",
      admissionsPerUnit: String(editing?.admissionsPerUnit ?? 1),
      phases: (editing?.phases ?? []).map((p) => ({
        "name.en": p.name.en ?? "",
        "name.am": p.name.am ?? "",
        price: toBirr(p.priceMinor, event.currency),
        quantityLimit: p.quantityLimit === undefined ? "" : String(p.quantityLimit),
        fromDate: dateOf(p.startsAt),
        fromTime: hhmmOf(p.startsAt),
        toDate: dateOf(p.endsAt),
        toTime: hhmmOf(p.endsAt),
      })),
    };
    const used = editing
      ? editing.stock.sold + editing.stock.reserved + editing.stock.held > 0
      : false;
    const live = ["SCHEDULED", "PUBLISHED", "SALES_PAUSED"].includes(event.status);
    const priceText = (x: (typeof types)[number]) =>
      t(`portal.events.tickets.price.${x.pricing}`, {
        price: formatPrice(
          x.pricing === "PAID" ? x.priceMinor : (x.minPriceMinor ?? 0),
          x.currency,
          language,
        ),
      });
    body = (
      <div className="flex max-w-3xl flex-col gap-10">
        <p className="bv-type-body max-w-2xl text-fg-muted">{t("portal.events.tickets.intro")}</p>

        <section className="flex flex-col gap-3">
          <h2 className="bv-type-title2">{t("portal.events.tickets.types")}</h2>
          {types.length === 0 ? (
            <p className="bv-type-body text-fg-muted">{t("portal.events.tickets.none")}</p>
          ) : (
            <ul className={listClass}>
              {types.map((x) => (
                <li key={x.id}>
                  <Link
                    href={`${base}?step=tickets&type=${x.id}`}
                    aria-current={x.id === editing?.id ? "true" : undefined}
                    className="flex min-h-14 flex-col gap-1 px-3 py-3 hover:bg-surface aria-[current=true]:bg-surface"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="bv-type-body font-semibold">{label(x)}</span>
                      <span className="bv-type-label text-fg-muted">
                        {t(`portal.events.tickets.status.${x.status}`)}
                      </span>
                    </span>
                    <span className="bv-type-caption text-fg-muted">
                      {priceText(x)}
                      {" · "}
                      {x.quantity === undefined
                        ? t("portal.events.tickets.noLimit")
                        : t("portal.events.tickets.perDate", { count: x.quantity })}
                      {x.stock.sold + x.stock.held > 0
                        ? ` · ${t("portal.events.tickets.taken", { sold: x.stock.sold, held: x.stock.held })}`
                        : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {typeParam !== "new" ? (
            <Link href={`${base}?step=tickets&type=new`} className={`self-start ${buttonClass}`}>
              {t("portal.events.tickets.add")}
            </Link>
          ) : null}
        </section>

        {typeParam === "new" || editing ? (
          <section className="flex flex-col gap-4">
            <h2 className="bv-type-title2">
              {editing ? label(editing) : t("portal.events.tickets.add")}
            </h2>
            <TicketTypeForm
              key={editing?.id ?? "new"}
              language={language}
              orgId={orgId}
              eventId={eventId}
              typeId={editing?.id ?? null}
              currency={event.currency}
              initial={initial}
              others={types
                .filter((x) => x.id !== editing?.id && x.status !== "ARCHIVED")
                .map((x) => ({ id: x.id, label: label(x) }))}
            />
            {editing ? (
              used ? (
                <p className="bv-type-caption max-w-prose text-fg-muted">
                  {t("portal.events.tickets.archiveHint")}
                </p>
              ) : (
                <ConfirmButton
                  label={t("portal.events.tickets.delete")}
                  question={t("portal.events.tickets.deleteConfirm")}
                  action={deleteTicketType.bind(null, language, orgId, eventId, editing.id)}
                />
              )
            ) : null}
          </section>
        ) : null}

        {types.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2">{t("portal.events.tickets.capacity")}</h2>
            <CapacityForm
              language={language}
              orgId={orgId}
              eventId={eventId}
              total={capacity.total === undefined ? "" : String(capacity.total)}
              pools={capacity.pools}
              types={types
                .filter((x) => x.status !== "ARCHIVED")
                .map((x) => ({ id: x.id, label: label(x) }))}
            />
          </section>
        ) : null}

        <section className="flex flex-col gap-3">
          <h2 className="bv-type-title2">{t("portal.events.tickets.holds")}</h2>
          <p className="bv-type-caption max-w-prose text-fg-muted">
            {t("portal.events.tickets.holdsHint")}
          </p>
          {live ? (
            <>
              {holdList.items.length === 0 ? (
                <p className="bv-type-body text-fg-muted">{t("portal.events.tickets.holdNone")}</p>
              ) : (
                <ul className={listClass}>
                  {holdList.items.map((h) => (
                    <li
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-3"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="bv-type-body font-semibold">
                          {h.name} · {h.quantity}
                        </span>
                        <span className="bv-type-caption text-fg-muted">
                          {h.ticketTypeId
                            ? label(types.find((x) => x.id === h.ticketTypeId) ?? { name: {} })
                            : t("portal.events.tickets.holdTotal")}
                          {" · "}
                          {h.status === "ACTIVE"
                            ? t("portal.events.tickets.holdActive")
                            : t("portal.events.tickets.holdReleased")}
                        </span>
                      </span>
                      {h.status === "ACTIVE" ? (
                        <ConfirmButton
                          label={t("portal.events.tickets.holdRelease")}
                          action={releaseHold.bind(null, language, orgId, eventId, h.id)}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              <HoldForm
                language={language}
                orgId={orgId}
                eventId={eventId}
                types={types
                  .filter((x) => x.status !== "ARCHIVED")
                  .map((x) => ({ id: x.id, label: label(x) }))}
                dates={event.occurrences.map((o) => ({
                  id: o.id,
                  label: `${whenText(o.startsAt, zone, language)}${o.slotLabel ? ` · ${o.slotLabel}` : ""}`,
                }))}
              />
            </>
          ) : (
            <p className="bv-type-body text-fg-muted">{t("portal.events.tickets.holdsLocked")}</p>
          )}
        </section>
      </div>
    );
  } else if (step === "sales") {
    const sales = unwrap(
      await api.GET("/v1/orgs/{orgId}/events/{eventId}/sales", {
        params: { path: { orgId, eventId } },
      }),
    );
    body = <SalesPanel sales={sales} language={language} zone={zone} />;
  } else if (step === "attendees") {
    const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
    const filters = {
      q: one(rawFind),
      date: one(rawDate),
      ticket: one(rawTicket),
      status: one(rawStatus),
      checkedIn: one(rawIn) === "true" || one(rawIn) === "false" ? one(rawIn) : "",
    };
    const cursor = one(rawCursor);
    const [attendeePage, typeList] = await Promise.all([
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/attendees", {
          params: {
            path: { orgId, eventId },
            query: {
              q: filters.q || undefined,
              occurrenceId: filters.date || undefined,
              ticketTypeId: filters.ticket || undefined,
              status: (filters.status || undefined) as "VALID" | undefined,
              checkedIn: filters.checkedIn ? filters.checkedIn === "true" : undefined,
              cursor: cursor || undefined,
            },
          },
        })
        .then(unwrap),
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/ticket-types", {
          params: { path: { orgId, eventId } },
        })
        .then(unwrap),
    ]);
    body = (
      <AttendeeList
        page={attendeePage}
        filters={filters}
        cursor={cursor}
        base={base}
        language={language}
        zone={zone}
        orgId={orgId}
        eventId={eventId}
        dates={event.occurrences.map((o) => ({
          id: o.id,
          label: `${whenText(o.startsAt, zone, language)}${o.slotLabel ? ` · ${o.slotLabel}` : ""}`,
        }))}
        types={typeList.items.map((x) => ({ id: x.id, label: pick(x.name, language) || "—" }))}
        anyTickets={attendeePage.matching > 0 || Boolean(filters.q || filters.status)}
      />
    );
  } else if (step === "manage") {
    const [sales, lifecycle] = await Promise.all([
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/sales", { params: { path: { orgId, eventId } } })
        .then(unwrap),
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/lifecycle", {
          params: { path: { orgId, eventId } },
        })
        .then(unwrap),
    ]);
    body = (
      <ManagePanel
        language={language}
        orgId={orgId}
        eventId={eventId}
        status={event.status}
        zone={zone}
        dates={event.occurrences
          .filter((o) => isUpcoming(o.endsAt))
          .map((o) => ({
            id: o.id,
            label: `${whenText(o.startsAt, zone, language)}${o.slotLabel ? ` · ${o.slotLabel}` : ""}`,
          }))}
        tickets={sales.ticketsSold}
        refundMinor={Math.max(0, sales.money.grossMinor - sales.money.refundedMinor)}
        currency={sales.currency}
        history={lifecycle.items}
      />
    );
  } else if (step === "content") {
    const c = event.content;
    const pair = (field: string, texts?: Record<string, string>) => ({
      [`${field}.en`]: texts?.en ?? "",
      [`${field}.am`]: texts?.am ?? "",
    });
    body = (
      <ContentForm
        language={language}
        orgId={orgId}
        eventId={eventId}
        initial={{
          agenda: (c.agenda ?? []).map((a) => ({ time: a.time ?? "", ...pair("title", a.title) })),
          lineup: (c.lineup ?? []).map((p) => ({ name: p.name, ...pair("role", p.role) })),
          faqs: (c.faqs ?? []).map((f) => ({
            ...pair("question", f.question),
            ...pair("answer", f.answer),
          })),
          highlights: (c.highlights ?? []).map((h) => pair("text", h)),
          links: (c.links ?? []).map((l) => ({ label: l.label, url: l.url })),
        }}
      />
    );
  } else if (step === "settings") {
    const s = event.settings;
    body = (
      <SettingsForm
        language={language}
        orgId={orgId}
        eventId={eventId}
        initial={{
          refundPolicy: s.refundPolicy,
          refundPolicyText: s.refundPolicyText ?? "",
          minAge: s.minAge === undefined ? "" : String(s.minAge),
          maxTicketsPerOrder: s.maxTicketsPerOrder,
          waitlist: s.waitlist,
          transfers: s.transfers,
          askMarketingConsent: s.askMarketingConsent,
        }}
      />
    );
  } else {
    const missing = event.readiness.filter((r) => r.required && !r.met);
    const ready = missing.length === 0;
    body = (
      <div className="flex max-w-2xl flex-col gap-6">
        {event.reviewNote && draft ? (
          <p role="status" className="bv-type-body border-s-4 border-danger ps-4">
            {t("portal.events.review.sentBack", { note: event.reviewNote })}
          </p>
        ) : null}

        {draft ? (
          <>
            <ul className="divide-y divide-border border-y border-border">
              {event.readiness.map((r) => (
                <li
                  key={r.code}
                  className="flex min-h-11 items-center justify-between gap-3 px-3 py-2"
                >
                  <span className="bv-type-body">
                    {t(`portal.events.check.${r.code as "DETAILS"}`)}
                  </span>
                  <span className="bv-type-label text-fg-muted">
                    {r.met ? "✓" : r.required ? "—" : ""}
                  </span>
                </li>
              ))}
            </ul>
            <p className="bv-type-body">
              {ready ? t("portal.events.review.ready") : t("portal.events.review.needed")}
            </p>
            <p className="bv-type-caption text-fg-muted">{t("portal.events.review.firstEvent")}</p>
            {ready ? <SubmitForm language={language} orgId={orgId} eventId={eventId} /> : null}
            <ConfirmButton
              label={t("portal.events.review.delete")}
              question={t("portal.events.review.deleteConfirm")}
              action={deleteEvent.bind(null, language, orgId, eventId)}
            />
          </>
        ) : (
          <>
            <p className="bv-type-body">
              {event.status === "PENDING_REVIEW"
                ? t("portal.events.review.waiting")
                : event.status === "SCHEDULED" && event.publishAt
                  ? t("portal.events.review.scheduled", {
                      time: whenText(event.publishAt, zone, language),
                    })
                  : event.status === "PUBLISHED"
                    ? t("portal.events.review.published")
                    : t(`portal.events.status.${event.status}`)}
            </p>
            {event.status === "PUBLISHED" ? (
              <p className="bv-type-caption text-fg-muted">{t("portal.events.review.tickets")}</p>
            ) : null}
            {event.status === "PENDING_REVIEW" || event.status === "SCHEDULED" ? (
              <ConfirmButton
                label={t("portal.events.review.withdraw")}
                action={withdrawEvent.bind(null, language, orgId, eventId)}
              />
            ) : null}
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href={`/${language}/business/o/${orgId}/events`}
          className="bv-type-label text-fg-muted hover:text-fg"
        >
          {t("portal.events.title")}
        </Link>
        <h1 className="bv-type-title1">{title}</h1>
        <p className="bv-type-label text-fg-muted">
          {t(`portal.events.status.${event.status}`)} · {t(eventKindKey(event.kind))}
        </p>
      </div>

      <nav aria-label={title} className="flex gap-1 overflow-x-auto border-b border-border">
        {[...(running ? RUNNING_STEPS : []), ...STEPS].map((s) => (
          <Link
            key={s}
            href={`${base}?step=${s}`}
            aria-current={s === step ? "step" : undefined}
            className={`bv-type-label -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 ${
              s === step
                ? "border-primary text-fg"
                : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {s === "sales" || s === "attendees" || s === "manage"
              ? t(`events.ops.step.${s}`)
              : s === "venue" && event.kind === "CLASS_SERIES"
                ? t("events.class.step")
                : t(`portal.events.step.${s}`)}
          </Link>
        ))}
      </nav>

      {body}
    </>
  );
}
