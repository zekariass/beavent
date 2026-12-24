"use server";

import { revalidatePath } from "next/cache";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";

/** What the instructor, the room or the place is already doing at the time of a date (the API's `clashes`). */
export interface Clash {
  subject: "INSTRUCTOR" | "ROOM" | "PLACE";
  kind: "APPOINTMENT" | "BLOCK" | "CLASS" | "HOLD" | "TIME_OFF" | "CLOSED";
  occurrenceId: string;
  startsAt: string;
  endsAt: string;
  label?: string;
}

export interface ClassState {
  error?: string;
  done?: string;
  clashes?: Clash[];
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const page = (language: string, orgId: string, eventId: string) =>
  `/${language}/business/o/${orgId}/events/${eventId}`;

/** A refused answer: what clashes when the API names it, else its own words. */
function refusal(language: string, error: unknown, fallback: string): ClassState {
  const clashes = (error as { clashes?: Clash[] } | undefined)?.clashes;
  return clashes?.length ? { clashes } : { error: problemMessage(error, language, fallback) };
}

/** Sets the place, instructor, room and places of a class, or only looks for clashes when asked to. */
export async function saveClass(
  language: string,
  orgId: string,
  eventId: string,
  _: ClassState,
  form: FormData,
): Promise<ClassState> {
  const t = translator(routeLanguage(language));
  const capacity = Number(text(form, "capacity"));
  const body = {
    locationId: text(form, "locationId"),
    instructorStaffId: text(form, "instructorStaffId"),
    roomResourceId: text(form, "roomResourceId"),
    capacity: text(form, "capacity") && Number.isInteger(capacity) ? capacity : undefined,
  };
  const api = await portalApi(language);
  if (text(form, "intent") === "check") {
    const { data, error } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/class/check", {
      params: { path: { orgId, eventId } },
      body,
    });
    if (!data) return refusal(language, error, t("events.class.error"));
    if (!data.ok) return { clashes: data.clashes };
    // A warning, not a refusal: the instructor's rota does not cover every date, and the class may still be saved.
    const outside = data.outsideHours?.length ?? 0;
    return {
      done: outside
        ? t("events.class.checkOutsideHours", { count: outside })
        : t("events.class.checkOk"),
    };
  }
  const { response, error } = await api.PUT("/v1/orgs/{orgId}/events/{eventId}/class", {
    params: { path: { orgId, eventId } },
    body,
  });
  if (!response.ok) return refusal(language, error, t("events.class.error"));
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.class.saved") };
}

/** One date gets its own instructor and/or room (a substitute), or goes back to the class's. */
export async function changeClassDate(
  language: string,
  orgId: string,
  eventId: string,
  occurrenceId: string,
  _: ClassState,
  form: FormData,
): Promise<ClassState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/events/{eventId}/class/dates/{occurrenceId}", {
    params: { path: { orgId, eventId, occurrenceId } },
    body: {
      instructorStaffId: text(form, "instructorStaffId") || undefined,
      roomResourceId: text(form, "roomResourceId") || undefined,
    },
  });
  if (!response.ok) return refusal(language, error, t("events.class.error"));
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.class.date.changed") };
}
