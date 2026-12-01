"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { localToInstant } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemText } from "@/lib/business/session";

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
        (["MULTI_DAY", "RECURRING", "TIMED_ENTRY"] as const).find(
          (k) => k === text(form, "kind"),
        ) ?? "SINGLE",
      sourceLanguage: text(form, "sourceLanguage") === "en" ? "en" : "am",
    },
  });
  if (!data) return { error: problemText(error, t("portal.events.error")) };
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
    if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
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
  if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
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
  if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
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
  if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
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
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/content", {
    params: { path: { orgId, eventId } },
    body: { agenda, lineup, faqs, highlights, links },
  });
  if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
  revalidatePath(`${base(language, orgId)}/${eventId}`);
  return { done: t("portal.events.saved") };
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
  if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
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
  if (!response.ok) return { error: problemText(error, t("portal.events.error")) };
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
