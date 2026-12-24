"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parse } from "@beavent/money";
import { localToInstant } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";

export interface EventState {
  error?: string;
  done?: string;
}

const ZONE = "Africa/Addis_Ababa";
const base = (language: string, orgId: string) => `/${language}/business/o/${orgId}/events`;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Starts an event as a draft and opens its first wizard step. */
export async function createEvent(
  language: string,
  orgId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events", {
    params: { path: { orgId } },
    body: {
      title: text(form, "title"),
      category: text(form, "category"),
      kind:
        (["MULTI_DAY", "RECURRING", "TIMED_ENTRY", "CLASS_SERIES"] as const).find(
          (k) => k === text(form, "kind"),
        ) ?? "SINGLE",
      sourceLanguage: text(form, "sourceLanguage") === "en" ? "en" : "am",
    },
  });
  if (!data) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(base(language, orgId));
  redirect(`${base(language, orgId)}/${data.id}?step=details`);
}

/** The title, summary and description in each language that has a title. */
export async function saveDetails(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const api = await portalApi(language);
  for (const lang of ["am", "en"] as const) {
    const title = text(form, `title.${lang}`);
    if (!title) continue;
    const { response, error } = await api.PUT(
      "/v1/orgs/{orgId}/events/{eventId}/translations/{language}",
      {
        params: { path: { orgId, eventId, language: lang } },
        body: {
          title,
          summary: text(form, `summary.${lang}`) || undefined,
          description: text(form, `description.${lang}`) || undefined,
        },
      },
    );
    if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  }
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

/** Dates and times typed in Ethiopian local time. */
export async function saveSchedule(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const zone = text(form, "timezone") || ZONE;
  const startDate = text(form, "startDate");
  const startTime = text(form, "startTime");
  const endDate = text(form, "endDate") || startDate;
  const endTime = text(form, "endTime");
  const doorsTime = text(form, "doorsTime");
  if (!startDate || !startTime || !endTime) return { error: t("portal.events.error") };
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/schedule", {
    params: { path: { orgId, eventId } },
    body: {
      startsAt: localToInstant(startDate, startTime, zone),
      endsAt: localToInstant(endDate, endTime, zone),
      timezone: zone,
      doorsOpenAt: doorsTime ? localToInstant(startDate, doorsTime, zone) : undefined,
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

/** How a recurring or timed-entry event repeats; every date is made when this is saved. */
export async function savePattern(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const timed = text(form, "kind") === "TIMED_ENTRY";
  const number = (name: string) => {
    const n = Number(text(form, name));
    return text(form, name) && Number.isInteger(n) ? n : undefined;
  };
  const byCount = text(form, "ends") === "count";
  const skip = [...rows(form, "skip").values()].flatMap((r) =>
    r.get("date") ? [r.get("date")!] : [],
  );
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/pattern", {
    params: { path: { orgId, eventId } },
    body: {
      frequency: text(form, "frequency") as "DAILY",
      interval: number("interval"),
      weekdays:
        text(form, "frequency") === "WEEKLY"
          ? (form.getAll("weekday").map(String) as (
              "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU"
            )[])
          : undefined,
      startsOn: text(form, "startsOn"),
      until: byCount ? undefined : text(form, "until") || undefined,
      count: byCount ? number("count") : undefined,
      skip,
      timezone: text(form, "timezone") || ZONE,
      startTime: text(form, "startTime"),
      durationMinutes: timed ? undefined : number("durationMinutes"),
      doorsBeforeMinutes: timed ? undefined : number("doorsBeforeMinutes"),
      closesAt: timed ? text(form, "closesAt") || undefined : undefined,
      slotMinutes: timed ? number("slotMinutes") : undefined,
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

/** Where it is: an own place or a shared venue, and/or online. */
export async function saveVenue(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const place = text(form, "place");
  const provider = text(form, "onlineProvider");
  const revealDate = text(form, "revealDate");
  const revealTime = text(form, "revealTime");
  const online = provider
    ? {
        provider: provider as "ZOOM",
        url: text(form, "onlineUrl") || undefined,
        instructions: text(form, "instructions") || undefined,
        revealAt:
          revealDate && revealTime ? localToInstant(revealDate, revealTime, ZONE) : undefined,
      }
    : undefined;
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/venue", {
    params: { path: { orgId, eventId } },
    body: {
      locationId: text(form, "locationId") || undefined,
      placeId: place === "shared" ? text(form, "placeId") || undefined : undefined,
      online,
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

/** The repeaters arrive as `agenda.0.time`, `agenda.0.title.en` … ; rows with nothing in them are left out. */
function rows(form: FormData, group: string): Map<number, Map<string, string>> {
  const out = new Map<number, Map<string, string>>();
  for (const [key, value] of form.entries()) {
    const match = key.match(new RegExp(`^${group}\\.(\\d+)\\.(.+)$`));
    if (!match || typeof value !== "string" || !value.trim()) continue;
    const index = Number(match[1]);
    if (!out.has(index)) out.set(index, new Map());
    out.get(index)!.set(match[2]!, value.trim());
  }
  return new Map([...out.entries()].sort((a, b) => a[0] - b[0]));
}

const texts = (row: Map<string, string>, field: string): Record<string, string> | undefined => {
  const out: Record<string, string> = {};
  for (const lang of ["am", "en"]) {
    const v = row.get(`${field}.${lang}`);
    if (v) out[lang] = v;
  }
  return Object.keys(out).length ? out : undefined;
};

/** Agenda, line-up, questions, highlights and links. */
export async function saveContent(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const agenda = [...rows(form, "agenda").values()].flatMap((r) => {
    const title = texts(r, "title");
    return title ? [{ time: r.get("time"), title }] : [];
  });
  const lineup = [...rows(form, "lineup").values()].flatMap((r) => {
    const name = r.get("name");
    return name ? [{ name, role: texts(r, "role") }] : [];
  });
  const faqs = [...rows(form, "faq").values()].flatMap((r) => {
    const question = texts(r, "question");
    const answer = texts(r, "answer");
    return question && answer ? [{ question, answer }] : [];
  });
  const highlights = [...rows(form, "highlight").values()].flatMap((r) => {
    const h = texts(r, "text");
    return h ? [h] : [];
  });
  const links = [...rows(form, "link").values()].flatMap((r) => {
    const label = r.get("label");
    const url = r.get("url");
    return label && url ? [{ label, url }] : [];
  });
  const cohosts = [...rows(form, "cohost").values()].flatMap((r) => {
    const name = r.get("name");
    return name ? [{ name, url: r.get("url") || undefined }] : [];
  });
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/content", {
    params: { path: { orgId, eventId } },
    body: { agenda, lineup, faqs, highlights, links, cohosts },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

const COVER_TYPES = ["image/jpeg", "image/png"];
const COVER_MAX_BYTES = 10 * 1024 * 1024;

/** The optional description of the cover picture in each language, as the form has it (blank ones are left out). */
function coverAltText(form: FormData): Record<string, string> {
  const alt: Record<string, string> = {};
  for (const lang of ["am", "en"] as const) {
    const value = text(form, `alt_${lang}`);
    if (value) alt[lang] = value;
  }
  return alt;
}

/**
 * Uploads a picture (EVENT_MEDIA, JPEG or PNG up to 10 MB) to the organization, waits for it to be checked and
 * processed, and sets it as the event's cover. Nothing is changed unless every step worked.
 */
export async function uploadCover(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const file = form.get("cover");
  if (!(file instanceof File) || file.size === 0) return { error: t("portal.events.cover.pick") };
  if (!COVER_TYPES.includes(file.type)) return { error: t("portal.events.cover.wrongType") };
  if (file.size > COVER_MAX_BYTES) return { error: t("portal.events.cover.tooLarge") };
  const api = await portalApi(language);
  const started = await api.POST("/v1/orgs/{orgId}/files", {
    params: { path: { orgId } },
    body: {
      purpose: "EVENT_MEDIA",
      contentType: file.type,
      sizeBytes: file.size,
      fileName: file.name.slice(0, 200),
    },
  });
  if (!started.data)
    return {
      error: problemMessage(started.error, language, t("portal.events.cover.uploadFailed")),
    };
  const { file: created, upload } = started.data;
  try {
    const sent = await fetch(upload.url, {
      method: upload.method,
      headers: upload.headers,
      body: new Uint8Array(await file.arrayBuffer()),
    });
    if (!sent.ok) return { error: t("portal.events.cover.uploadFailed") };
  } catch {
    return { error: t("portal.events.cover.uploadFailed") };
  }
  const completed = await api.POST("/v1/orgs/{orgId}/files/{fileId}/complete", {
    params: { path: { orgId, fileId: created.id } },
  });
  if (!completed.data)
    return {
      error: problemMessage(completed.error, language, t("portal.events.cover.uploadFailed")),
    };
  // Processing (scan, strip metadata, resize) runs in the background: wait a little for it.
  let status = completed.data.status;
  for (let i = 0; i < 15 && status !== "READY" && status !== "REJECTED"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const current = await api.GET("/v1/orgs/{orgId}/files/{fileId}", {
      params: { path: { orgId, fileId: created.id } },
    });
    status = current.data?.status ?? status;
  }
  if (status === "REJECTED") return { error: t("portal.events.cover.rejected") };
  if (status !== "READY") return { error: t("portal.events.cover.processing") };
  const { response, error } = await api.PUT("/v1/orgs/{orgId}/events/{eventId}/cover", {
    params: { path: { orgId, eventId } },
    body: { fileId: created.id, altText: coverAltText(form) },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.cover.saved") };
}

/** Changes only the description of the picture that is the cover now. */
export async function saveCoverAlt(
  language: string,
  orgId: string,
  eventId: string,
  coverFileId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/cover", {
    params: { path: { orgId, eventId } },
    body: { fileId: coverFileId, altText: coverAltText(form) },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.cover.altSaved") };
}

/** Takes the cover picture away (the file stays in the organization's files). */
export async function removeCover(
  language: string,
  orgId: string,
  eventId: string,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/cover", {
    params: { path: { orgId, eventId } },
    body: {},
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.cover.removed") };
}

export async function saveSettings(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const age = Number(text(form, "minAge"));
  const max = Number(text(form, "maxTicketsPerOrder"));
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/settings", {
    params: { path: { orgId, eventId } },
    body: {
      refundPolicy: text(form, "refundPolicy") as "NO_REFUNDS",
      refundPolicyText: text(form, "refundPolicyText") || undefined,
      minAge: text(form, "minAge") && Number.isInteger(age) ? age : undefined,
      maxTicketsPerOrder: Number.isInteger(max) && max > 0 ? max : 10,
      waitlist: form.get("waitlist") === "on",
      transfers: form.get("transfers") === "on",
      askMarketingConsent: form.get("askMarketingConsent") === "on",
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

/** Sends the event for review, or publishes it now or at a time. */
export async function submitEvent(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const date = text(form, "publishDate");
  const time = text(form, "publishTime");
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/submit", {
    params: { path: { orgId, eventId } },
    body: { publishAt: date && time ? localToInstant(date, time, ZONE) : undefined },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(base(language, orgId));
  redirect(`${base(language, orgId)}/${eventId}?step=review`);
}

export async function withdrawEvent(
  language: string,
  orgId: string,
  eventId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/withdraw", {
    params: { path: { orgId, eventId } },
  });
  revalidatePath(base(language, orgId));
  redirect(`${base(language, orgId)}/${eventId}?step=details`);
}

export async function deleteEvent(language: string, orgId: string, eventId: string): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/events/{eventId}", { params: { path: { orgId, eventId } } });
  revalidatePath(base(language, orgId));
  redirect(`${base(language, orgId)}?tab=DRAFTS`);
}

/** "150" or "150.50" in the event's currency as minor units; `null` when empty, `NaN` when it is not an amount. */
function minor(value: string, currency: string): number | null {
  if (!value.trim()) return null;
  try {
    return parse(value, currency).amountMinor;
  } catch {
    return Number.NaN;
  }
}

/** A date and a time from the form as an instant in the event's zone; the time defaults to midnight. */
function instantOf(form: FormData, dateName: string, timeName: string): string | undefined {
  const date = text(form, dateName);
  return date ? localToInstant(date, text(form, timeName) || "00:00", ZONE) : undefined;
}

/** Adds a ticket type (`typeId` null) or saves changes to one. */
export async function saveTicketType(
  language: string,
  orgId: string,
  eventId: string,
  typeId: string | null,
  currency: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const pricing = text(form, "pricing") as "PAID" | "FREE" | "DONATION" | "PAY_WHAT_YOU_WANT";
  const price = minor(text(form, "price"), currency);
  const least = minor(text(form, "minPrice"), currency);
  const phaseRows = [...rows(form, "phase").values()];
  const phasePrices = phaseRows.map((r) => minor(r.get("price") ?? "", currency));
  if ([price, least, ...phasePrices].some((v) => v !== null && Number.isNaN(v))) {
    return { error: t("portal.events.tickets.amountError") };
  }
  const whole = (name: string) => {
    const n = Number(text(form, name));
    return text(form, name) && Number.isInteger(n) ? n : undefined;
  };
  const texts = (en: string, am: string) => {
    const out: Record<string, string> = {};
    if (text(form, en)) out.en = text(form, en);
    if (text(form, am)) out.am = text(form, am);
    return out;
  };
  const phases = phaseRows.flatMap((r, i) => {
    const name: Record<string, string> = {};
    if (r.get("name.en")) name.en = r.get("name.en")!;
    if (r.get("name.am")) name.am = r.get("name.am")!;
    if (!phasePrices[i] && !Object.keys(name).length) return [];
    const at = (date?: string, time?: string) =>
      date ? localToInstant(date, time || "00:00", ZONE) : undefined;
    return [
      {
        name,
        priceMinor: phasePrices[i] ?? 0,
        startsAt: at(r.get("fromDate"), r.get("fromTime")),
        endsAt: at(r.get("toDate"), r.get("toTime")),
        quantityLimit: r.get("quantityLimit") ? Number(r.get("quantityLimit")) : undefined,
      },
    ];
  });
  const body = {
    name: texts("name.en", "name.am"),
    description: texts("description.en", "description.am"),
    pricing,
    priceMinor: pricing === "FREE" ? 0 : (price ?? 0),
    minPriceMinor:
      pricing === "DONATION" || pricing === "PAY_WHAT_YOU_WANT" ? (least ?? 0) : undefined,
    visibility: text(form, "visibility") as "VISIBLE",
    quantity: whole("quantity"),
    minPerOrder: whole("minPerOrder"),
    maxPerOrder: whole("maxPerOrder"),
    salesStartAt: instantOf(form, "salesStartDate", "salesStartTime"),
    salesEndAt: instantOf(form, "salesEndDate", "salesEndTime"),
    releaseAfterTicketTypeId: text(form, "releaseAfter") || undefined,
    transferable: form.get("transferable") === "on",
    requiresAttendeeDetails: form.get("requiresAttendeeDetails") === "on",
    feeHandling: text(form, "feeHandling") as "PASS_TO_BUYER",
    admissionsPerUnit: whole("admissionsPerUnit"),
    status: text(form, "status") as "ACTIVE",
    phases: pricing === "PAID" ? phases : [],
    validity: (form.get("pass") === "on" ? "ALL_OCCURRENCES" : "SINGLE_OCCURRENCE") as
      "ALL_OCCURRENCES" | "SINGLE_OCCURRENCE",
  };
  const api = await portalApi(language);
  const { data, error } = typeId
    ? await api.PUT("/v1/orgs/{orgId}/events/{eventId}/ticket-types/{typeId}", {
        params: { path: { orgId, eventId, typeId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/events/{eventId}/ticket-types", {
        params: { path: { orgId, eventId } },
        body,
      });
  if (!data) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  if (!typeId) redirect(`${base(language, orgId)}/${eventId}?step=tickets`);
  return { done: t("portal.events.saved") };
}

export async function deleteTicketType(
  language: string,
  orgId: string,
  eventId: string,
  typeId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/events/{eventId}/ticket-types/{typeId}", {
    params: { path: { orgId, eventId, typeId } },
  });
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  redirect(`${base(language, orgId)}/${eventId}?step=tickets`);
}

/** What one date holds, and the pools several ticket types share (sent as JSON by the form). */
export async function saveCapacity(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const payload = JSON.parse(String(form.get("payload") ?? "{}")) as {
    total: string;
    pools: { name: string; quantity: string; ticketTypeIds: string[] }[];
  };
  const total = Number(payload.total);
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/capacity", {
    params: { path: { orgId, eventId } },
    body: {
      total: payload.total.trim() && Number.isInteger(total) ? total : undefined,
      pools: payload.pools
        .filter((p) => p.name.trim())
        .map((p) => ({
          name: p.name.trim(),
          quantity: Number(p.quantity),
          ticketTypeIds: p.ticketTypeIds,
        })),
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

/** Keeps tickets back from sale for sponsors, guests or press. */
export async function createHold(
  language: string,
  orgId: string,
  eventId: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/holds", {
    params: { path: { orgId, eventId } },
    body: {
      name: text(form, "name"),
      quantity: Number(text(form, "quantity")),
      ticketTypeId: text(form, "ticketTypeId") || undefined,
      occurrenceId: text(form, "occurrenceId") || undefined,
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
}

export async function releaseHold(
  language: string,
  orgId: string,
  eventId: string,
  holdId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/events/{eventId}/holds/{holdId}", {
    params: { path: { orgId, eventId, holdId } },
  });
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  redirect(`${base(language, orgId)}/${eventId}?step=tickets`);
}

// --- what buyers are asked, and offered, at checkout (plan 6.4) --------------------------------------------------

const checkoutBase = (language: string, orgId: string, eventId: string, part: string) =>
  `${base(language, orgId)}/${eventId}?step=checkout&part=${part}`;

/** Asks buyers a question (`questionId` null) or changes one. The answers to choose from arrive as `choice.N.*`. */
export async function saveQuestion(
  language: string,
  orgId: string,
  eventId: string,
  questionId: string | null,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const kind = text(form, "kind") === "CHOICE" ? "CHOICE" : "TEXT";
  const choices = [...rows(form, "choice").values()].flatMap((r) => {
    const label = texts(r, "label");
    return label ? [{ key: r.get("key"), label }] : [];
  });
  const body = {
    label:
      texts(new Map([...form.entries()].map(([k, v]) => [k, String(v).trim()])), "label") ?? {},
    scope: text(form, "scope") === "ATTENDEE" ? ("ATTENDEE" as const) : ("ORDER" as const),
    kind: kind as "TEXT" | "CHOICE",
    required: form.get("required") === "on",
    choices: kind === "CHOICE" ? choices : [],
  };
  const api = await portalApi(language);
  const { data, error } = questionId
    ? await api.PUT("/v1/orgs/{orgId}/events/{eventId}/questions/{questionId}", {
        params: { path: { orgId, eventId, questionId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/events/{eventId}/questions", {
        params: { path: { orgId, eventId } },
        body,
      });
  if (!data) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  if (!questionId) redirect(checkoutBase(language, orgId, eventId, "questions"));
  return { done: t("portal.events.saved") };
}

export async function deleteQuestion(
  language: string,
  orgId: string,
  eventId: string,
  questionId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/events/{eventId}/questions/{questionId}", {
    params: { path: { orgId, eventId, questionId } },
  });
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  redirect(checkoutBase(language, orgId, eventId, "questions"));
}

/** Makes an access code that unlocks hidden ticket types (`codeId` null), or changes one. */
export async function saveAccessCode(
  language: string,
  orgId: string,
  eventId: string,
  codeId: string | null,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const uses = text(form, "maxUses");
  const body = {
    code: text(form, "code"),
    label: text(form, "label") || undefined,
    maxUses: uses && Number.isInteger(Number(uses)) ? Number(uses) : undefined,
    validFrom: instantOf(form, "fromDate", "fromTime"),
    validUntil: instantOf(form, "untilDate", "untilTime"),
    status: text(form, "status") === "DISABLED" ? ("DISABLED" as const) : ("ACTIVE" as const),
    ticketTypeIds: form.getAll("ticketTypeIds").map(String),
  };
  const api = await portalApi(language);
  const { data, error } = codeId
    ? await api.PUT("/v1/orgs/{orgId}/events/{eventId}/access-codes/{codeId}", {
        params: { path: { orgId, eventId, codeId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/events/{eventId}/access-codes", {
        params: { path: { orgId, eventId } },
        body,
      });
  if (!data) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  if (!codeId) redirect(checkoutBase(language, orgId, eventId, "codes"));
  return { done: t("portal.events.saved") };
}

export async function deleteAccessCode(
  language: string,
  orgId: string,
  eventId: string,
  codeId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/events/{eventId}/access-codes/{codeId}", {
    params: { path: { orgId, eventId, codeId } },
  });
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  redirect(checkoutBase(language, orgId, eventId, "codes"));
}

/** Adds an add-on for pickup at the event (`extraId` null), or changes one. */
export async function saveExtra(
  language: string,
  orgId: string,
  eventId: string,
  extraId: string | null,
  currency: string,
  _: EventState,
  form: FormData,
): Promise<EventState> {
  const t = translator(routeLanguage(language));
  const price = minor(text(form, "price"), currency);
  if (price === null || Number.isNaN(price)) {
    return { error: t("portal.events.tickets.amountError") };
  }
  const whole = (name: string) => {
    const n = Number(text(form, name));
    return text(form, name) && Number.isInteger(n) ? n : undefined;
  };
  const pair = (field: string) => {
    const out: Record<string, string> = {};
    if (text(form, `${field}.en`)) out.en = text(form, `${field}.en`);
    if (text(form, `${field}.am`)) out.am = text(form, `${field}.am`);
    return out;
  };
  const body = {
    name: pair("name"),
    description: pair("description"),
    pickupNote: pair("pickupNote"),
    priceMinor: price,
    quantity: whole("quantity"),
    maxPerOrder: whole("maxPerOrder"),
    status:
      (["PAUSED", "ARCHIVED"] as const).find((s) => s === text(form, "status")) ??
      ("ACTIVE" as const),
  };
  const api = await portalApi(language);
  const { data, error } = extraId
    ? await api.PUT("/v1/orgs/{orgId}/events/{eventId}/extras/{extraId}", {
        params: { path: { orgId, eventId, extraId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/events/{eventId}/extras", {
        params: { path: { orgId, eventId } },
        body,
      });
  if (!data) return { error: problemMessage(error, language, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  if (!extraId) redirect(checkoutBase(language, orgId, eventId, "extras"));
  return { done: t("portal.events.saved") };
}

export async function deleteExtra(
  language: string,
  orgId: string,
  eventId: string,
  extraId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/events/{eventId}/extras/{extraId}", {
    params: { path: { orgId, eventId, extraId } },
  });
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  redirect(checkoutBase(language, orgId, eventId, "extras"));
}
