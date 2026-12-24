"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import type { Translate } from "@beavent/i18n";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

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

function invalid(form: FormData, t: Translate): string | undefined {
  const b = body(form);
  for (const n of [b.latitude, b.longitude, b.capacity]) {
    if (n !== undefined && !Number.isFinite(n)) return t("admin.venues.badNumbers");
  }
  if (Object.keys(b.name).length === 0) return t("admin.venues.needName");
  return undefined;
}

export async function createVenue(_: VenueState, form: FormData): Promise<VenueState> {
  const admin = await adminT();
  const { t } = admin;
  const problem = invalid(form, t);
  if (problem) return { error: problem };
  const { data, error } = await (await staffApi()).POST("/v1/admin/venues", { body: body(form) });
  if (!data) return { error: problemMessage(error, admin, t("admin.venues.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/venues`);
  return { done: t("admin.venues.added") };
}

export async function updateVenue(
  venueId: string,
  _: VenueState,
  form: FormData,
): Promise<VenueState> {
  const admin = await adminT();
  const { t } = admin;
  const problem = invalid(form, t);
  if (problem) return { error: problem };
  const { data, error, response } = await (
    await staffApi()
  ).PUT("/v1/admin/venues/{venueId}", { params: { path: { venueId } }, body: body(form) });
  if (!data) {
    return {
      error: problemMessage(error, admin, t("admin.venues.notSaved")),
      needsConfirm: response.status === 409,
    };
  }
  revalidatePath(`${OPS_INTERNAL}/venues`);
  return { done: t("admin.savedShort") };
}

export async function setVenueStatus(
  venueId: string,
  action: "archive" | "restore",
  _: VenueState,
  form: FormData,
): Promise<VenueState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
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
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/venues`);
  return { done: action === "archive" ? t("admin.venues.archived") : t("admin.venues.restored") };
}
