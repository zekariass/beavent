"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { problemText, staffApi } from "@/lib/ops/session";

export interface VenueState {
  error?: string;
  done?: string;
  /** The change would show on live events: ask again with the confirmation. */
  needsConfirm?: boolean;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const number = (form: FormData, name: string) => {
  const raw = text(form, name);
  return raw === "" ? undefined : Number(raw);
};
const pair = (form: FormData, field: string) => {
  const out: Record<string, string> = {};
  for (const lang of ["en", "am"] as const) {
    const value = text(form, `${field}.${lang}`);
    if (value) out[lang] = value;
  }
  return out;
};

function body(form: FormData) {
  const latitude = number(form, "latitude");
  const longitude = number(form, "longitude");
  const capacity = number(form, "capacity");
  return {
    marketCode: text(form, "marketCode") || undefined,
    name: pair(form, "name"),
    landmark: pair(form, "landmark"),
    accessibility: pair(form, "accessibility"),
    addressLine: text(form, "addressLine") || undefined,
    city: text(form, "city") || undefined,
    areaId: text(form, "areaId") || undefined,
    latitude,
    longitude,
    capacity,
    confirmLiveEvents: form.get("confirmLiveEvents") === "on",
  };
}

function invalid(form: FormData): string | undefined {
  const b = body(form);
  for (const n of [b.latitude, b.longitude, b.capacity]) {
    if (n !== undefined && !Number.isFinite(n)) return "Coordinates and capacity are numbers.";
  }
  if (Object.keys(b.name).length === 0) return "Give the venue a name, in English or Amharic.";
  return undefined;
}

export async function createVenue(_: VenueState, form: FormData): Promise<VenueState> {
  const problem = invalid(form);
  if (problem) return { error: problem };
  const { data, error } = await (await staffApi()).POST("/v1/admin/venues", { body: body(form) });
  if (!data) return { error: problemText(error, "The venue was not saved.") };
  revalidatePath(`${OPS_INTERNAL}/venues`);
  return { done: "Added. Organizers can pick it now." };
}

export async function updateVenue(
  venueId: string,
  _: VenueState,
  form: FormData,
): Promise<VenueState> {
  const problem = invalid(form);
  if (problem) return { error: problem };
  const { data, error, response } = await (
    await staffApi()
  ).PUT("/v1/admin/venues/{venueId}", { params: { path: { venueId } }, body: body(form) });
  if (!data) {
    return {
      error: problemText(error, "The venue was not saved."),
      needsConfirm: response.status === 409,
    };
  }
  revalidatePath(`${OPS_INTERNAL}/venues`);
  return { done: "Saved." };
}

export async function setVenueStatus(
  venueId: string,
  action: "archive" | "restore",
  _: VenueState,
  form: FormData,
): Promise<VenueState> {
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: "Say why, in a few words. It is kept in the audit log." };
  const api = await staffApi();
  const { data, error } =
    action === "archive"
      ? await api.POST("/v1/admin/venues/{venueId}/archive", {
          params: { path: { venueId } },
          body: { reason },
        })
      : await api.POST("/v1/admin/venues/{venueId}/restore", {
          params: { path: { venueId } },
          body: { reason },
        });
  if (!data) return { error: problemText(error, "It was not saved.") };
  revalidatePath(`${OPS_INTERNAL}/venues`);
  return { done: action === "archive" ? "Archived." : "Restored." };
}
