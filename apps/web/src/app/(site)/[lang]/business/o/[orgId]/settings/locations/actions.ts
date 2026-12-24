"use server";

import { minorFromInput } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { portalApi, problemMessage } from "@/lib/business/session";
import { addDays, addisInstant, isClock, isIsoDate } from "@/lib/business/zone";
import { routeLanguage, translator } from "@/lib/i18n";
import { phoneFrom } from "@/lib/phone";

export interface LocationState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const base = (language: string, orgId: string) => `/${language}/business/o/${orgId}/settings`;

type Hours = { isoWeekday: number; opensAt: string; closesAt: string };

/** The opening hours rows the form sends as JSON; null when one is not a weekday with an opening before its closing. */
function hoursFrom(value: string): Hours[] | null {
  try {
    const rows = JSON.parse(value) as Hours[];
    if (!Array.isArray(rows)) return null;
    for (const r of rows) {
      const ok =
        Number.isInteger(r.isoWeekday) &&
        r.isoWeekday >= 1 &&
        r.isoWeekday <= 7 &&
        isClock(r.opensAt) &&
        isClock(r.closesAt) &&
        r.opensAt < r.closesAt;
      if (!ok) return null;
    }
    return rows.map((r) => ({
      isoWeekday: r.isoWeekday,
      opensAt: r.opensAt,
      closesAt: r.closesAt,
    }));
  } catch {
    return null;
  }
}

/** The location the form describes, or the sentence that says what is wrong. */
function locationBody(language: string, legalEntityId: string, form: FormData) {
  const t = translator(routeLanguage(language));
  const phoneText = text(form, "phone");
  const typed = phoneText ? phoneFrom(language, phoneText) : null;
  if (typed && !typed.ok) return { error: typed.message };
  const hours = hoursFrom(text(form, "hours") || "[]");
  if (!hours) return { error: t("settings.loc.badHours") };
  const lat = text(form, "latitude");
  const lng = text(form, "longitude");
  let geo: { latitude: number; longitude: number } | undefined;
  if (lat || lng) {
    const latitude = Number(lat);
    const longitude = Number(lng);
    const ok =
      lat !== "" &&
      lng !== "" &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180;
    if (!ok) return { error: t("settings.loc.badPin") };
    geo = { latitude, longitude };
  }
  const mode = text(form, "serviceMode");
  return {
    body: {
      name: text(form, "name"),
      legalEntityId,
      timezone: "Africa/Addis_Ababa",
      address: {
        countryCode: "ET",
        adminAreaId: text(form, "adminAreaId"),
        landmark: text(form, "landmark"),
        ...(text(form, "addressLine") ? { addressLine: text(form, "addressLine") } : {}),
        ...(geo ? { geo } : {}),
      },
      ...(typed?.ok ? { phone: typed.phone } : {}),
      ...(text(form, "email") ? { email: text(form, "email") } : {}),
      serviceMode: (["ON_PREMISES", "MOBILE_ONLY", "BOTH"].includes(mode)
        ? mode
        : "ON_PREMISES") as "ON_PREMISES",
      onlineBooking: form.get("onlineBooking") === "on",
      closedOnPublicHolidays: form.get("closedOnPublicHolidays") === "on",
      hours,
    },
  };
}

/** Adds a location (a branch or a second place). */
export async function createLocation(
  language: string,
  orgId: string,
  legalEntityId: string,
  _: LocationState,
  form: FormData,
): Promise<LocationState> {
  const t = translator(routeLanguage(language));
  const built = locationBody(language, legalEntityId, form);
  if (!built.body) return { error: built.error };
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/locations", { params: { path: { orgId } }, body: built.body });
  if (!data) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(base(language, orgId));
  redirect(`${base(language, orgId)}/locations/${data.id}`);
}

/** Changes the details, address, pin and opening hours of a location. */
export async function saveLocation(
  language: string,
  orgId: string,
  locationId: string,
  legalEntityId: string,
  version: number,
  _: LocationState,
  form: FormData,
): Promise<LocationState> {
  const t = translator(routeLanguage(language));
  const built = locationBody(language, legalEntityId, form);
  if (!built.body) return { error: built.error };
  const { data, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/locations/{locationId}", {
    params: { path: { orgId, locationId }, header: { "If-Match": `"${version}"` } },
    body: built.body,
  });
  if (!data) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(base(language, orgId));
  return { done: t("settings.loc.saved") };
}

/** Closes the location for whole days: from the first day to the last day, both included. */
export async function addClosure(
  language: string,
  orgId: string,
  locationId: string,
  _: LocationState,
  form: FormData,
): Promise<LocationState> {
  const t = translator(routeLanguage(language));
  const from = text(form, "from");
  const to = text(form, "to") || from;
  if (!isIsoDate(from) || !isIsoDate(to) || to < from)
    return { error: t("settings.closure.badDates") };
  const reason = text(form, "reason");
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/locations/{locationId}/closures", {
    params: { path: { orgId, locationId } },
    body: {
      startsAt: addisInstant(from, "00:00"),
      endsAt: addisInstant(addDays(to, 1), "00:00"),
      ...(reason ? { reason } : {}),
    },
  });
  if (!data) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(`${base(language, orgId)}/locations/${locationId}`);
  return { done: t("settings.closure.added") };
}

export async function removeClosure(
  language: string,
  orgId: string,
  locationId: string,
  closureId: string,
): Promise<LocationState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/locations/{locationId}/closures/{closureId}", {
    params: { path: { orgId, locationId, closureId } },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(`${base(language, orgId)}/locations/${locationId}`);
  return { done: t("settings.closure.removed") };
}

/** A place the business travels to (for at-home services) with its travel fee and time. */
export async function addServiceArea(
  language: string,
  orgId: string,
  locationId: string,
  _: LocationState,
  form: FormData,
): Promise<LocationState> {
  const t = translator(routeLanguage(language));
  const fee = minorFromInput(text(form, "fee") || "0");
  const minutes = Number(text(form, "minutes") || "0");
  if (
    fee === null ||
    !Number.isInteger(minutes) ||
    minutes < 0 ||
    minutes > 600 ||
    !text(form, "name")
  ) {
    return { error: t("settings.area.bad") };
  }
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/locations/{locationId}/service-areas", {
    params: { path: { orgId, locationId } },
    body: {
      name: text(form, "name"),
      ...(text(form, "adminAreaId") ? { adminAreaId: text(form, "adminAreaId") } : {}),
      travelFeeMinor: fee,
      travelMinutes: minutes,
      isActive: true,
    },
  });
  if (!data) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(`${base(language, orgId)}/locations/${locationId}`);
  return { done: t("settings.area.added") };
}

export async function removeServiceArea(
  language: string,
  orgId: string,
  locationId: string,
  areaId: string,
): Promise<LocationState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/locations/{locationId}/service-areas/{areaId}", {
    params: { path: { orgId, locationId, areaId } },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(`${base(language, orgId)}/locations/${locationId}`);
  return { done: t("settings.area.removed") };
}
