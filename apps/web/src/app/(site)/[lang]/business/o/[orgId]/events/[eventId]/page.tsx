import Link from "next/link";
import { localized } from "@beavent/i18n";
import { defaultDisplayPreferences, formatDualDate, zoned } from "@beavent/calendar";
import { localDateOf } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, publicApi, unwrap } from "@/lib/business/session";
import { deleteEvent, deleteTicketType, releaseHold, withdrawEvent } from "../actions";
import { whenText } from "../when";
import {
  CheckRow,
  Notice,
  StatusLabel,
  formatPrice,
  toBirr,
  buttonClass,
  listClass,
  tableHeadClass,
  textButtonClass,
  tableWrapClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { pick } from "@beavent/venue";
import { ConfirmButton } from "./DeleteDraft";
import { AttendeeList } from "./AttendeeList";
import { ManagePanel } from "./ManagePanel";
import { SalesCapNotice, SalesPanel } from "./SalesPanel";
import { WaitlistPanel } from "./WaitlistPanel";
import { PatternForm } from "./PatternForm";
import { ClassForm } from "./ClassForm";
import { ClassDates } from "./ClassDates";
import { CapacityForm, HoldForm, TicketTypeForm, type TicketTypeInitial } from "./TicketForms";
import {
  AccessCodeForm,
  ExtraForm,
  QuestionForm,
  type CodeInitial,
  type ExtraInitial,
  type QuestionInitial,
} from "./CheckoutSetup";
import { deleteAccessCode, deleteExtra, deleteQuestion } from "../actions";
import { eventKindKey } from "@/lib/event-text";
import {
  ContentForm,
  CoverForm,
  DetailsForm,
  ScheduleForm,
  SettingsForm,
  SubmitForm,
  VenueForm,
} from "./Steps";

const STEPS = [
  "details",
  "schedule",
  "venue",
  "tickets",
  "content",
  "settings",
  "checkout",
  "review",
] as const;
/** The parts of the checkout step: what buyers are asked, the codes that unlock tickets, and the add-ons. */
const CHECKOUT_PARTS = ["questions", "codes", "extras"] as const;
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
    part: rawPart,
    item: rawItem,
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
      pass: editing?.validity === "ALL_OCCURRENCES",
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
    const prefs = { ...defaultDisplayPreferences(language), timeZone: zone };
    const dayTime = (instant: string) =>
      `${formatDualDate(instant, prefs, { year: false }).primary}, ${hhmm(instant, zone)}`;
    const salesText = (x: (typeof types)[number]) => {
      if (x.salesEndAt && !isUpcoming(x.salesEndAt)) return t("portal.events.tickets.salesEnded");
      const starts = x.salesStartAt && isUpcoming(x.salesStartAt) ? x.salesStartAt : "";
      if (starts && x.salesEndAt)
        return t("portal.events.tickets.salesBetween", {
          from: dayTime(starts),
          to: dayTime(x.salesEndAt),
        });
      if (starts) return t("portal.events.tickets.salesFrom", { date: dayTime(starts) });
      if (x.salesEndAt)
        return t("portal.events.tickets.salesUntil", { date: dayTime(x.salesEndAt) });
      return t("portal.events.tickets.salesNow");
    };
    body = (
      <div className="flex max-w-4xl flex-col gap-10">
        <p className="bv-type-body max-w-2xl text-fg-muted">{t("portal.events.tickets.intro")}</p>

        <section className="flex flex-col gap-3">
          <h2 className="bv-type-title1">{t("portal.events.tickets.types")}</h2>
          {types.length === 0 ? (
            <p className="bv-type-body text-fg-muted">{t("portal.events.tickets.none")}</p>
          ) : (
            <div className={tableWrapClass}>
              <table className="w-full border-collapse text-start">
                <thead className={tableHeadClass}>
                  <tr className="max-md:hidden">
                    <th scope="col" className="px-4 py-3 text-start font-normal">
                      {t("portal.events.tickets.col.ticket")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start font-normal">
                      {t("portal.events.tickets.col.price")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start font-normal">
                      {t("portal.events.tickets.col.perDate")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start font-normal">
                      {t("portal.events.tickets.col.perOrder")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start font-normal">
                      {t("portal.events.tickets.col.sales")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {types.map((x) => (
                    <tr
                      key={x.id}
                      aria-current={x.id === editing?.id ? "true" : undefined}
                      className="hover:bg-surface aria-[current=true]:bg-surface max-md:flex max-md:flex-col max-md:gap-1 max-md:px-4 max-md:py-3"
                    >
                      <td className="px-4 py-3 max-md:p-0">
                        <Link
                          href={`${base}?step=tickets&type=${x.id}`}
                          className="bv-type-label-strong inline-flex min-h-12 items-center underline-offset-4 hover:underline"
                        >
                          {label(x)}
                        </Link>
                        {x.status !== "ACTIVE" ? (
                          <span className="ms-2">
                            <StatusLabel tone={x.status === "ARCHIVED" ? "neutral" : "warning"}>
                              {t(`portal.events.tickets.status.${x.status}`)}
                            </StatusLabel>
                          </span>
                        ) : null}
                      </td>
                      <td className="bv-type-body px-4 py-3 max-md:p-0">{priceText(x)}</td>
                      <td className="bv-type-body px-4 py-3 max-md:p-0">
                        {x.quantity === undefined ? t("portal.events.tickets.noLimit") : x.quantity}
                        {x.stock.sold + x.stock.held > 0 ? (
                          <span className="bv-type-caption block text-fg-muted">
                            {t("portal.events.tickets.taken", {
                              sold: x.stock.sold,
                              held: x.stock.held,
                            })}
                          </span>
                        ) : null}
                      </td>
                      <td className="bv-type-body px-4 py-3 max-md:p-0">
                        {x.minPerOrder ?? 1} – {x.maxPerOrder ?? event.settings.maxTicketsPerOrder}
                      </td>
                      <td className="bv-type-body px-4 py-3 max-md:p-0">{salesText(x)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {typeParam !== "new" ? (
            <Link
              href={`${base}?step=tickets&type=new`}
              className={`self-start ${textButtonClass}`}
            >
              {t("portal.events.tickets.add")}
            </Link>
          ) : null}
        </section>

        {typeParam === "new" || editing ? (
          <section className="flex flex-col gap-4 rounded-xl border border-border bg-surface-raised p-6">
            <h2 className="bv-type-title1">
              {editing
                ? t("portal.events.tickets.editTitle", { name: label(editing) })
                : t("portal.events.tickets.add")}
            </h2>
            <TicketTypeForm
              key={editing?.id ?? "new"}
              language={language}
              orgId={orgId}
              eventId={eventId}
              typeId={editing?.id ?? null}
              currency={event.currency}
              initial={initial}
              classSeries={event.kind === "CLASS_SERIES"}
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
  } else if (step === "checkout") {
    const part = CHECKOUT_PARTS.find((p) => p === rawPart) ?? "questions";
    const itemParam = typeof rawItem === "string" ? rawItem : "";
    const partLink = (p: string, item?: string) =>
      `${base}?step=checkout&part=${p}${item ? `&item=${item}` : ""}`;
    let content;
    if (part === "questions") {
      const questions = unwrap(
        await api.GET("/v1/orgs/{orgId}/events/{eventId}/questions", {
          params: { path: { orgId, eventId } },
        }),
      );
      const typeList = unwrap(
        await api.GET("/v1/orgs/{orgId}/events/{eventId}/ticket-types", {
          params: { path: { orgId, eventId } },
        }),
      );
      const active = questions.items.filter((q) => q.status === "ACTIVE");
      const archived = questions.items.filter((q) => q.status === "ARCHIVED");
      const editing = questions.items.find((q) => q.id === itemParam && q.status === "ACTIVE");
      const initial: QuestionInitial = {
        labelEn: editing?.label.en ?? "",
        labelAm: editing?.label.am ?? "",
        scope: editing?.scope ?? "ORDER",
        kind: editing?.kind ?? "TEXT",
        required: editing?.required ?? false,
        choices: (editing?.choices ?? []).map((c) => ({
          key: c.key,
          en: c.label.en ?? "",
          am: c.label.am ?? "",
        })),
        answered: (editing?.answers ?? 0) > 0,
      };
      const askedPerTicket = active.some((q) => q.scope === "ATTENDEE");
      const noDetails = !typeList.items.some(
        (x) => x.requiresAttendeeDetails && x.status !== "ARCHIVED",
      );
      content = (
        <div className="flex max-w-3xl flex-col gap-8">
          <p className="bv-type-body max-w-2xl text-fg-muted">{t("events.questions.intro")}</p>
          {askedPerTicket && noDetails ? (
            <p role="status" className="bv-type-body border-s-4 border-primary ps-4">
              {t("events.questions.needDetails")}
            </p>
          ) : null}
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2">{t("events.questions.title")}</h2>
            {active.length === 0 ? (
              <p className="bv-type-body text-fg-muted">{t("events.questions.none")}</p>
            ) : (
              <ul className={listClass}>
                {active.map((q) => (
                  <li key={q.id}>
                    <Link
                      href={partLink("questions", q.id)}
                      aria-current={q.id === editing?.id ? "true" : undefined}
                      className="flex min-h-14 flex-col gap-1 px-3 py-3 hover:bg-surface aria-[current=true]:bg-surface"
                    >
                      <span className="bv-type-body font-semibold">
                        {pick(q.label, language) || "—"}
                      </span>
                      <span className="bv-type-caption text-fg-muted">
                        {[
                          t(`events.questions.scope.${q.scope}`),
                          t(`events.questions.kind.${q.kind}`),
                          q.required ? t("events.questions.requiredShort") : null,
                          q.answers > 0
                            ? t("events.questions.answered", { count: q.answers })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {itemParam !== "new" ? (
              <Link href={partLink("questions", "new")} className={`self-start ${textButtonClass}`}>
                {t("events.questions.add")}
              </Link>
            ) : null}
          </section>
          {itemParam === "new" || editing ? (
            <section className="flex flex-col gap-4">
              <h2 className="bv-type-title2">
                {editing ? pick(editing.label, language) || "—" : t("events.questions.add")}
              </h2>
              <QuestionForm
                key={editing?.id ?? "new"}
                language={language}
                orgId={orgId}
                eventId={eventId}
                questionId={editing?.id ?? null}
                initial={initial}
              />
              {editing ? (
                <ConfirmButton
                  label={t("events.questions.remove")}
                  question={t(
                    editing.answers > 0
                      ? "events.questions.archiveConfirm"
                      : "events.questions.deleteConfirm",
                  )}
                  action={deleteQuestion.bind(null, language, orgId, eventId, editing.id)}
                />
              ) : null}
            </section>
          ) : null}
          {archived.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h2 className="bv-type-title2">{t("events.questions.archived")}</h2>
              <p className="bv-type-caption text-fg-muted">{t("events.questions.archivedHint")}</p>
              <ul className={listClass}>
                {archived.map((q) => (
                  <li key={q.id} className="flex flex-col gap-1 px-3 py-3">
                    <span className="bv-type-body text-fg-muted">
                      {pick(q.label, language) || "—"}
                    </span>
                    <span className="bv-type-caption text-fg-muted">
                      {t("events.questions.answered", { count: q.answers })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      );
    }
    if (part === "codes") {
      const [codes, typeList] = await Promise.all([
        api
          .GET("/v1/orgs/{orgId}/events/{eventId}/access-codes", {
            params: { path: { orgId, eventId } },
          })
          .then(unwrap),
        api
          .GET("/v1/orgs/{orgId}/events/{eventId}/ticket-types", {
            params: { path: { orgId, eventId } },
          })
          .then(unwrap),
      ]);
      const hiddenTypes = typeList.items
        .filter((x) => x.visibility === "HIDDEN" && x.status !== "ARCHIVED")
        .map((x) => ({ id: x.id, label: pick(x.name, language) || "—" }));
      const nameOf = (id: string) => hiddenTypes.find((x) => x.id === id)?.label ?? "—";
      const editing = codes.items.find((c) => c.id === itemParam);
      const dateOf = (instant?: string) => (instant ? localDateOf(instant, zone) : "");
      const timeOf = (instant?: string) => (instant ? hhmm(instant, zone) : "");
      const initial: CodeInitial = {
        code: editing?.code ?? "",
        label: editing?.label ?? "",
        maxUses: editing?.maxUses === undefined ? "" : String(editing.maxUses),
        fromDate: dateOf(editing?.validFrom),
        fromTime: timeOf(editing?.validFrom),
        untilDate: dateOf(editing?.validUntil),
        untilTime: timeOf(editing?.validUntil),
        status: editing?.status ?? "ACTIVE",
        ticketTypeIds: editing?.ticketTypeIds ?? [],
        used: (editing?.uses ?? 0) > 0,
      };
      content = (
        <div className="flex max-w-3xl flex-col gap-8">
          <p className="bv-type-body max-w-2xl text-fg-muted">{t("events.codes.intro")}</p>
          {hiddenTypes.length === 0 ? (
            <div className="flex flex-col gap-2">
              <h2 className="bv-type-title2">{t("events.codes.noHidden.title")}</h2>
              <p className="bv-type-body max-w-prose text-fg-muted">
                {t("events.codes.noHidden.body")}
              </p>
              <Link
                href={`${base}?step=tickets`}
                className={`self-start ${editing ? secondaryButtonLargeClass : buttonClass}`}
              >
                {t("events.codes.noHidden.action")}
              </Link>
            </div>
          ) : null}
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2">{t("events.codes.title")}</h2>
            {codes.items.length === 0 ? (
              <p className="bv-type-body text-fg-muted">{t("events.codes.none")}</p>
            ) : (
              <ul className={listClass}>
                {codes.items.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={partLink("codes", c.id)}
                      aria-current={c.id === editing?.id ? "true" : undefined}
                      className="flex min-h-14 flex-col gap-1 px-3 py-3 hover:bg-surface aria-[current=true]:bg-surface"
                    >
                      <span className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="bv-type-body bv-numeric font-semibold">{c.code}</span>
                        <span className="bv-type-label text-fg-muted">
                          {t(`events.codes.status.${c.status}`)}
                        </span>
                      </span>
                      <span className="bv-type-caption text-fg-muted">
                        {[
                          c.label,
                          c.ticketTypeIds.map(nameOf).join(", "),
                          c.maxUses === undefined
                            ? t("events.codes.usedNoLimit", { count: c.uses })
                            : t("events.codes.usedOf", { used: c.uses, max: c.maxUses }),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {itemParam !== "new" && hiddenTypes.length > 0 ? (
              <Link href={partLink("codes", "new")} className={`self-start ${textButtonClass}`}>
                {t("events.codes.add")}
              </Link>
            ) : null}
          </section>
          {(itemParam === "new" && hiddenTypes.length > 0) || editing ? (
            <section className="flex flex-col gap-4">
              <h2 className="bv-type-title2">{editing ? editing.code : t("events.codes.add")}</h2>
              <AccessCodeForm
                key={editing?.id ?? "new"}
                language={language}
                orgId={orgId}
                eventId={eventId}
                codeId={editing?.id ?? null}
                initial={initial}
                hiddenTypes={hiddenTypes}
              />
              {editing ? (
                <ConfirmButton
                  label={t("events.codes.remove")}
                  question={t(
                    editing.uses > 0 ? "events.codes.disableConfirm" : "events.codes.deleteConfirm",
                  )}
                  action={deleteAccessCode.bind(null, language, orgId, eventId, editing.id)}
                />
              ) : null}
            </section>
          ) : null}
        </div>
      );
    }
    if (part === "extras") {
      const extras = unwrap(
        await api.GET("/v1/orgs/{orgId}/events/{eventId}/extras", {
          params: { path: { orgId, eventId } },
        }),
      );
      const editing = extras.items.find((x) => x.id === itemParam);
      const initial: ExtraInitial = {
        nameEn: editing?.name.en ?? "",
        nameAm: editing?.name.am ?? "",
        descriptionEn: editing?.description.en ?? "",
        descriptionAm: editing?.description.am ?? "",
        pickupEn: editing?.pickupNote.en ?? "",
        pickupAm: editing?.pickupNote.am ?? "",
        price: editing ? toBirr(editing.priceMinor, event.currency) : "",
        quantity: editing?.quantity === undefined ? "" : String(editing.quantity),
        maxPerOrder: String(editing?.maxPerOrder ?? 10),
        status: editing?.status ?? "ACTIVE",
      };
      content = (
        <div className="flex max-w-3xl flex-col gap-8">
          <p className="bv-type-body max-w-2xl text-fg-muted">{t("events.extras.intro")}</p>
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2">{t("events.extras.title")}</h2>
            {extras.items.length === 0 ? (
              <p className="bv-type-body text-fg-muted">{t("events.extras.none")}</p>
            ) : (
              <ul className={listClass}>
                {extras.items.map((x) => (
                  <li key={x.id}>
                    <Link
                      href={partLink("extras", x.id)}
                      aria-current={x.id === editing?.id ? "true" : undefined}
                      className="flex min-h-14 flex-col gap-1 px-3 py-3 hover:bg-surface aria-[current=true]:bg-surface"
                    >
                      <span className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="bv-type-body font-semibold">
                          {pick(x.name, language) || "—"}
                        </span>
                        <span className="bv-type-label text-fg-muted">
                          {t(`events.extras.status.${x.status}`)}
                        </span>
                      </span>
                      <span className="bv-type-caption text-fg-muted">
                        {formatPrice(x.priceMinor, x.currency, language)}
                        {" · "}
                        {x.quantity === undefined
                          ? t("portal.events.tickets.noLimit")
                          : t("portal.events.tickets.perDate", { count: x.quantity })}
                        {x.stock.sold + x.stock.reserved > 0
                          ? ` · ${t("events.extras.taken", { sold: x.stock.sold, reserved: x.stock.reserved })}`
                          : ""}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {itemParam !== "new" ? (
              <Link href={partLink("extras", "new")} className={`self-start ${textButtonClass}`}>
                {t("events.extras.add")}
              </Link>
            ) : null}
          </section>
          {itemParam === "new" || editing ? (
            <section className="flex flex-col gap-4">
              <h2 className="bv-type-title2">
                {editing ? pick(editing.name, language) || "—" : t("events.extras.add")}
              </h2>
              <ExtraForm
                key={editing?.id ?? "new"}
                language={language}
                orgId={orgId}
                eventId={eventId}
                extraId={editing?.id ?? null}
                currency={event.currency}
                initial={initial}
              />
              {editing ? (
                <>
                  <ConfirmButton
                    label={t("events.extras.remove")}
                    question={t(
                      editing.stock.sold + editing.stock.reserved > 0
                        ? "events.extras.archiveConfirm"
                        : "events.extras.deleteConfirm",
                    )}
                    action={deleteExtra.bind(null, language, orgId, eventId, editing.id)}
                  />
                  {editing.stock.sold + editing.stock.reserved > 0 ? (
                    <p className="bv-type-caption max-w-prose text-fg-muted">
                      {t("events.extras.priceHint")}
                    </p>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}
        </div>
      );
    }
    body = (
      <div className="flex flex-col gap-6">
        <p className="bv-type-body max-w-2xl text-fg-muted">{t("events.setup.intro")}</p>
        {CHECKOUT_PARTS.length > 1 ? (
          <nav aria-label={t("events.setup.step")} className="flex flex-wrap gap-2">
            {CHECKOUT_PARTS.map((p) => (
              <Link
                key={p}
                href={partLink(p)}
                aria-current={p === part ? "page" : undefined}
                className="bv-type-label inline-flex min-h-11 items-center rounded-lg px-4 text-fg-muted hover:bg-surface aria-[current=page]:bg-surface aria-[current=page]:text-fg"
              >
                {t(`events.setup.part.${p}`)}
              </Link>
            ))}
          </nav>
        ) : null}
        {content}
      </div>
    );
  } else if (step === "sales") {
    const [sales, waitlist] = await Promise.all([
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/sales", { params: { path: { orgId, eventId } } })
        .then(unwrap),
      // The waitlist is a side panel: if it does not load, the sales still show.
      api
        .GET("/v1/orgs/{orgId}/events/{eventId}/waitlist", {
          params: { path: { orgId, eventId } },
        })
        .then((r) => r.data ?? null)
        .catch(() => null),
    ]);
    body = (
      <div className="flex flex-col gap-8">
        <SalesPanel sales={sales} language={language} zone={zone} />
        {waitlist && (waitlist.enabled || waitlist.types.length > 0) ? (
          <WaitlistPanel overview={waitlist} language={language} zone={zone} />
        ) : null}
      </div>
    );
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
      <div className="flex flex-col gap-10">
        <CoverForm
          language={language}
          orgId={orgId}
          eventId={eventId}
          coverUrl={event.coverUrl}
          coverFileId={event.coverFileId}
          coverAltText={event.coverAltText}
        />
        <ContentForm
          language={language}
          orgId={orgId}
          eventId={eventId}
          initial={{
            agenda: (c.agenda ?? []).map((a) => ({
              time: a.time ?? "",
              ...pair("title", a.title),
            })),
            lineup: (c.lineup ?? []).map((p) => ({ name: p.name, ...pair("role", p.role) })),
            faqs: (c.faqs ?? []).map((f) => ({
              ...pair("question", f.question),
              ...pair("answer", f.answer),
            })),
            highlights: (c.highlights ?? []).map((h) => pair("text", h)),
            links: (c.links ?? []).map((l) => ({ label: l.label, url: l.url })),
            cohosts: (c.cohosts ?? []).map((h) => ({ name: h.name, url: h.url ?? "" })),
          }}
        />
      </div>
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
    // The limit on online sales before the first event has taken place, said before anything is on sale.
    const cap = unwrap(
      await api.GET("/v1/orgs/{orgId}/events/{eventId}/sales", {
        params: { path: { orgId, eventId } },
      }),
    ).salesCap;
    body = (
      <div className="flex max-w-3xl flex-col gap-6">
        {cap ? <SalesCapNotice cap={cap} currency={event.currency} language={language} /> : null}
        {event.reviewNote && draft ? (
          <div role="status">
            <Notice tone="danger">
              {t("portal.events.review.sentBack", { note: event.reviewNote })}
            </Notice>
          </div>
        ) : null}

        {draft ? (
          <>
            <section className="flex flex-col gap-3">
              <h2 className="bv-type-title1">{t("portal.events.review.before")}</h2>
              <ul className="divide-y divide-border border-b border-border">
                {event.readiness.map((r) => (
                  <CheckRow key={r.code} done={r.met}>
                    {t(`portal.events.check.${r.code as "DETAILS"}`)}
                    <span className="sr-only"> {r.met ? "✓" : r.required ? "—" : ""}</span>
                  </CheckRow>
                ))}
              </ul>
            </section>
            <Notice tone={ready ? "success" : "warning"}>
              {ready ? t("portal.events.review.ready") : t("portal.events.review.needed")}
            </Notice>
            <p className="bv-type-body text-fg-muted">{t("portal.events.review.firstEvent")}</p>
            {ready ? (
              <SubmitForm language={language} orgId={orgId} eventId={eventId}>
                <ConfirmButton
                  quiet
                  label={t("portal.events.review.delete")}
                  question={t("portal.events.review.deleteConfirm")}
                  action={deleteEvent.bind(null, language, orgId, eventId)}
                />
              </SubmitForm>
            ) : (
              <ConfirmButton
                quiet
                label={t("portal.events.review.delete")}
                question={t("portal.events.review.deleteConfirm")}
                action={deleteEvent.bind(null, language, orgId, eventId)}
              />
            )}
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
          className="bv-type-label inline-flex min-h-10 items-center gap-1 self-start font-semibold text-primary hover:underline"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="size-5 fill-none stroke-current stroke-[1.75] rtl:rotate-180"
          >
            <path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t("portal.events.title")}
        </Link>
        <h1 className="bv-type-display text-balance">{title}</h1>
        <p className="bv-type-label text-fg-muted">
          {t(`portal.events.status.${event.status}`)} · {t(eventKindKey(event.kind))}
        </p>
        {event.status !== "DRAFT" && event.status !== "PENDING_REVIEW" ? (
          <Link
            href={`/${language}/business/o/${orgId}/reviews?scope=events&eventId=${eventId}`}
            className="bv-type-label inline-flex min-h-10 items-center self-start font-semibold text-primary hover:underline"
          >
            {t("evrev.link")}
          </Link>
        ) : null}
      </div>

      {/* Phones scroll the tabs sideways; wider screens wrap them so none is cut off. */}
      <nav
        aria-label={title}
        className="flex gap-1 overflow-x-auto border-b border-border md:flex-wrap md:overflow-x-visible"
      >
        {[...(running ? RUNNING_STEPS : []), ...STEPS].map((s) => (
          <Link
            key={s}
            href={`${base}?step=${s}`}
            aria-current={s === step ? "step" : undefined}
            className={`bv-type-label -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 ${
              s === step
                ? "border-primary text-primary"
                : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {s === "sales" || s === "attendees" || s === "manage"
              ? t(`events.ops.step.${s}`)
              : s === "checkout"
                ? t("events.setup.step")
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
