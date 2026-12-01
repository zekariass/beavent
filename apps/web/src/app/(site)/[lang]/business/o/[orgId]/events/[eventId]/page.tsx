import Link from "next/link";
import { localized } from "@beavent/i18n";
import { zoned } from "@beavent/calendar";
import { localDateOf } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, publicApi, unwrap } from "@/lib/business/session";
import { deleteEvent, withdrawEvent } from "../actions";
import { whenText } from "../when";
import { ConfirmButton } from "./DeleteDraft";
import { PatternForm } from "./PatternForm";
import {
  ContentForm,
  DetailsForm,
  ScheduleForm,
  SettingsForm,
  SubmitForm,
  VenueForm,
} from "./Steps";

const STEPS = ["details", "schedule", "venue", "content", "settings", "review"] as const;
type Step = (typeof STEPS)[number];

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
  const { step: rawStep, q: rawQuery } = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const step: Step = STEPS.find((s) => s === rawStep) ?? "details";
  const query = typeof rawQuery === "string" ? rawQuery : "";
  const api = await portalApi(language);
  const event = unwrap(
    await api.GET("/v1/orgs/{orgId}/events/{eventId}", { params: { path: { orgId, eventId } } }),
  );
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
  } else if (step === "schedule" && (event.kind === "RECURRING" || event.kind === "TIMED_ENTRY")) {
    const p = event.pattern;
    const timed = event.kind === "TIMED_ENTRY";
    const shown = event.occurrences.slice(0, 10);
    body = (
      <div className="flex max-w-2xl flex-col gap-8">
        <PatternForm
          language={language}
          orgId={orgId}
          eventId={eventId}
          kind={event.kind}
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
          {t(`portal.events.status.${event.status}`)} · {t(`portal.events.kind.${event.kind}`)}
        </p>
      </div>

      <nav aria-label={title} className="flex gap-1 overflow-x-auto border-b border-border">
        {STEPS.map((s) => (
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
            {t(`portal.events.step.${s}`)}
          </Link>
        ))}
      </nav>

      {body}
    </>
  );
}
