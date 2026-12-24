"use server";

import type { Schemas } from "@beavent/api-client";
import { minorFromInput } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { GuardedState } from "@/components/business/GuardedDialog";
import { portalApi, problemMessage } from "@/lib/business/session";
import { actingClient, proofFrom, stepUpNeeded } from "@/lib/business/step-up";
import { routeLanguage, translator } from "@/lib/i18n";

// The event-services pages of the console (docs/11-event-vendors.md). Every right and every amount is the server's: an
// action sends what was typed and says what the answer was, in the page's language.

export interface VendorFormState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const base = (language: string, orgId: string) => `/${language}/business/o/${orgId}/vendors`;

/** A whole number from a field: `undefined` when empty, `NaN` when it is not a whole number. */
function whole(form: FormData, name: string): number | undefined {
  const value = text(form, name);
  if (value === "") return undefined;
  return /^\d+$/.test(value) ? Number(value) : Number.NaN;
}

const perLanguage = (en: string, am: string): Record<string, string> => ({
  ...(en ? { en } : {}),
  ...(am ? { am } : {}),
});

// --- Requests and quotes ---------------------------------------------------------------------------------------------

export type QuotePreviewResult =
  { ok: true; preview: Schemas["QuotePreview"] } | { ok: false; message: string };

/** What a quote would come to (the server's figures: the fee, the deposit, the rest). Nothing is saved or sent. */
export async function previewQuote(
  language: string,
  orgId: string,
  leadId: string,
  body: Schemas["QuoteInput"],
): Promise<QuotePreviewResult> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/quote-requests/{leadId}/quote-preview", {
    params: { path: { orgId, leadId } },
    body,
  });
  return data
    ? { ok: true, preview: data }
    : {
        ok: false,
        message: problemMessage(error, language, t("vendorConsole.quote.previewError")),
      };
}

/** Sends the quote to the customer; an earlier quote for the same request is replaced. */
export async function sendQuote(
  language: string,
  orgId: string,
  leadId: string,
  body: Schemas["QuoteInput"],
): Promise<{ ok: true } | { ok: false; message: string }> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/quote-requests/{leadId}/quote", {
    params: { path: { orgId, leadId } },
    body,
  });
  if (!data) {
    return {
      ok: false,
      message: problemMessage(error, language, t("vendorConsole.quote.sendError")),
    };
  }
  revalidatePath(base(language, orgId), "layout");
  return { ok: true };
}

/** Says the business cannot take the request; a quote it sent is withdrawn and the customer is told. */
export async function declineLead(
  language: string,
  orgId: string,
  leadId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const reason = text(form, "reason");
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/quote-requests/{leadId}/decline", {
    params: { path: { orgId, leadId } },
    body: reason ? { reason } : {},
  });
  if (!response.ok) {
    return { error: problemMessage(error, language, t("vendorConsole.decline.error")) };
  }
  revalidatePath(base(language, orgId), "layout");
  return { done: t("vendorConsole.decline.done") };
}

// --- Profile and packages ----------------------------------------------------------------------------------------------

/** The settings of the event-services business: what it offers, where from, capacity, and its usual terms. */
export async function saveProfile(
  language: string,
  orgId: string,
  _: VendorFormState,
  form: FormData,
): Promise<VendorFormState> {
  const t = translator(routeLanguage(language));
  const categories = form.getAll("category").map(String);
  const locationId = text(form, "locationId");
  const perDay = whole(form, "eventsPerDay");
  const deposit = whole(form, "depositPercent");
  const freeCancel = whole(form, "freeCancelDays");
  const restDue = whole(form, "balanceDueDays");
  const min = whole(form, "minGuests");
  const max = whole(form, "maxGuests");
  if (categories.length < 1 || categories.length > 6) {
    return { error: t("vendorsConsole.profile.pickCategory") };
  }
  if (!locationId) return { error: t("vendorsConsole.profile.pickLocation") };
  if (perDay === undefined || Number.isNaN(perDay) || perDay < 1 || perDay > 20) {
    return { error: t("vendorConsole.profile.perDayInvalid") };
  }
  if (deposit === undefined || Number.isNaN(deposit) || deposit < 1 || deposit > 100) {
    return { error: t("vendorConsole.profile.depositInvalid") };
  }
  if (freeCancel === undefined || Number.isNaN(freeCancel) || freeCancel > 90) {
    return { error: t("vendorConsole.profile.freeCancelInvalid") };
  }
  if (restDue === undefined || Number.isNaN(restDue) || restDue > 60) {
    return { error: t("vendorConsole.profile.restDueInvalid") };
  }
  if (
    (min !== undefined && (Number.isNaN(min) || min < 1)) ||
    (max !== undefined && (Number.isNaN(max) || max < 1)) ||
    (min !== undefined && max !== undefined && min > max)
  ) {
    return { error: t("vendorConsole.profile.guestsInvalid") };
  }
  const { data, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/vendor-profile", {
    params: { path: { orgId } },
    body: {
      locationId,
      categories,
      eventsPerDay: perDay,
      depositPercent: deposit,
      freeCancelDays: freeCancel,
      balanceDueDays: restDue,
      ...(min ? { minGuests: min } : {}),
      ...(max ? { maxGuests: max } : {}),
      status: form.get("taking") === "on" ? "ACTIVE" : "PAUSED",
    },
  });
  if (!data) return { error: problemMessage(error, language, t("vendorConsole.profile.error")) };
  revalidatePath(base(language, orgId), "layout");
  return { done: t("vendorConsole.profile.saved") };
}

/** Adds a package, or changes one (`packageId`); on success the person goes back to the profile and its packages. */
export async function savePackage(
  language: string,
  orgId: string,
  packageId: string | null,
  _: VendorFormState,
  form: FormData,
): Promise<VendorFormState> {
  const t = translator(routeLanguage(language));
  const nameEn = text(form, "nameEn");
  const nameAm = text(form, "nameAm");
  const descEn = text(form, "descEn");
  const descAm = text(form, "descAm");
  const priceMinor = minorFromInput(text(form, "price"));
  const min = whole(form, "minGuests");
  const max = whole(form, "maxGuests");
  const hours = whole(form, "hours");
  if (!nameEn && !nameAm) return { error: t("vendorsConsole.packages.nameNeeded") };
  if (priceMinor === null || priceMinor <= 0)
    return { error: t("vendorsConsole.packages.priceNeeded") };
  if (
    (min !== undefined && (Number.isNaN(min) || min < 1)) ||
    (max !== undefined && (Number.isNaN(max) || max < 1)) ||
    (min !== undefined && max !== undefined && min > max) ||
    (hours !== undefined && (Number.isNaN(hours) || hours < 1 || hours > 48))
  ) {
    return { error: t("vendorConsole.packages.rangeInvalid") };
  }
  const body: Schemas["VendorPackageInput"] = {
    categoryCode: text(form, "categoryCode"),
    name: perLanguage(nameEn, nameAm),
    ...(descEn || descAm ? { description: perLanguage(descEn, descAm) } : {}),
    pricing: text(form, "pricing") === "FIXED" ? "FIXED" : "PER_GUEST",
    priceMinor,
    ...(min ? { minGuests: min } : {}),
    ...(max ? { maxGuests: max } : {}),
    ...(hours ? { hours } : {}),
  };
  const api = await portalApi(language);
  const { data, error } = packageId
    ? await api.PUT("/v1/orgs/{orgId}/vendor-packages/{packageId}", {
        params: { path: { orgId, packageId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } }, body });
  if (!data) return { error: problemMessage(error, language, t("vendorConsole.packages.error")) };
  revalidatePath(base(language, orgId), "layout");
  redirect(`${base(language, orgId)}/profile?saved=package`);
}

/** Takes a package off the vendor's page; quotes already sent keep what they said. */
export async function archivePackage(
  language: string,
  orgId: string,
  packageId: string,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/vendor-packages/{packageId}", {
    params: { path: { orgId, packageId } },
  });
  if (!response.ok) {
    return { error: problemMessage(error, language, t("vendorConsole.packages.error")) };
  }
  revalidatePath(base(language, orgId), "layout");
  return { done: t("vendorConsole.packages.archivedDone") };
}

// --- Availability ----------------------------------------------------------------------------------------------------

/** Closes a day (no new bookings on it; bookings already there stand), with a note only the business sees. */
export async function closeDay(
  language: string,
  orgId: string,
  date: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const note = text(form, "note");
  const { response, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/vendor-availability/closed-days/{date}", {
    params: { path: { orgId, date } },
    body: note ? { note } : {},
  });
  if (!response.ok) {
    return { error: problemMessage(error, language, t("vendorConsole.availability.error")) };
  }
  revalidatePath(`${base(language, orgId)}/availability`);
  return { done: t("vendorConsole.availability.closedDone") };
}

/** Opens a closed day again. */
export async function openDay(
  language: string,
  orgId: string,
  date: string,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/vendor-availability/closed-days/{date}", {
    params: { path: { orgId, date } },
  });
  if (!response.ok) {
    return { error: problemMessage(error, language, t("vendorConsole.availability.error")) };
  }
  revalidatePath(`${base(language, orgId)}/availability`);
  return { done: t("vendorConsole.availability.opened") };
}

/** Changes how many events can be done on one day; the rest of the settings stay as they are (they are saved as a whole). */
export async function saveCapacity(
  language: string,
  orgId: string,
  _: VendorFormState,
  form: FormData,
): Promise<VendorFormState> {
  const t = translator(routeLanguage(language));
  const perDay = whole(form, "eventsPerDay");
  if (perDay === undefined || Number.isNaN(perDay) || perDay < 1 || perDay > 20) {
    return { error: t("vendorConsole.availability.perDayInvalid") };
  }
  const api = await portalApi(language);
  const current = await api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } });
  const p = current.data;
  if (!p)
    return {
      error: problemMessage(current.error, language, t("vendorConsole.availability.error")),
    };
  if (!p.configured || !p.locationId) return { error: t("vendorConsole.availability.setupFirst") };
  const { data, error } = await api.PUT("/v1/orgs/{orgId}/vendor-profile", {
    params: { path: { orgId } },
    body: {
      locationId: p.locationId,
      categories: p.categories.map((c) => c.code),
      eventsPerDay: perDay,
      depositPercent: p.depositPercent ?? 30,
      freeCancelDays: p.freeCancelDays ?? 14,
      balanceDueDays: p.balanceDueDays ?? 1,
      ...(p.minGuests ? { minGuests: p.minGuests } : {}),
      ...(p.maxGuests ? { maxGuests: p.maxGuests } : {}),
      status: p.status ?? "ACTIVE",
    },
  });
  if (!data) {
    return { error: problemMessage(error, language, t("vendorConsole.availability.error")) };
  }
  revalidatePath(base(language, orgId), "layout");
  return { done: t("vendorConsole.availability.capacitySaved") };
}

// --- Bookings --------------------------------------------------------------------------------------------------------

/** Records that the rest was paid directly (cash, transfer). It is audited and cannot be undone. */
export async function recordRest(
  language: string,
  orgId: string,
  bookingId: string,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/vendor-bookings/{bookingId}/balance-received", {
    params: { path: { orgId, bookingId } },
  });
  if (!data) return { error: problemMessage(error, language, t("vendorConsole.rest.error")) };
  revalidatePath(base(language, orgId), "layout");
  return { done: t("vendorConsole.rest.done") };
}

/**
 * Cancels a booking as the vendor: everything the customer paid goes back and the customer is told. Above the refund
 * threshold the API asks for a fresh one-time code first: the dialog then shows the code fields and sends this again.
 */
export async function cancelBooking(
  language: string,
  orgId: string,
  bookingId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const reason = text(form, "reason");
  const { data, error } = await acting.api.POST(
    "/v1/orgs/{orgId}/vendor-bookings/{bookingId}/cancel",
    { params: { path: { orgId, bookingId } }, body: reason ? { reason } : {} },
  );
  if (!data) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("vendorConsole.cancel.error")) };
  }
  revalidatePath(base(language, orgId), "layout");
  return { done: t("vendorConsole.cancel.done") };
}
