"use server";

import { redirect } from "next/navigation";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";

export interface OnboardingState {
  orgId?: string;
  legalEntityId?: string;
  error?: string;
  /** Everything is created and the person stays on the page (event services continue in the Business app). */
  done?: { orgId: string; home: string };
}

type Capability = "APPOINTMENTS" | "EVENTS" | "VENDOR";
const CAPABILITIES: readonly Capability[] = ["APPOINTMENTS", "EVENTS", "VENDOR"];

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/**
 * What the person will do (appointments, events, event services; one or several) decides the organization's kind,
 * its category and its capabilities. Someone who only sells tickets is an event organizer; everyone else is a business
 * (an event-services business has the "Event services" category).
 */
function plan(form: FormData, organizerCategoryId: string, vendorCategoryId: string) {
  const chosen = form.getAll("does").map(String) as Capability[];
  const capabilities = CAPABILITIES.filter((c) => chosen.includes(c));
  if (capabilities.length === 0) return null;
  const appointments = capabilities.includes("APPOINTMENTS");
  const events = capabilities.includes("EVENTS");
  return {
    capabilities,
    kind: appointments || !events ? ("BUSINESS" as const) : ("EVENT_ORGANIZER" as const),
    categoryId: appointments
      ? text(form, "categoryId")
      : events
        ? organizerCategoryId
        : vendorCategoryId,
  };
}

/**
 * The organization with what it does, then registration and tax, then (for a business that takes appointments or offers
 * event services) the first location; a retry continues where it stopped.
 */
export async function createBusiness(
  language: string,
  organizerCategoryId: string,
  vendorCategoryId: string,
  state: OnboardingState,
  form: FormData,
): Promise<OnboardingState> {
  const t = translator(routeLanguage(language));
  const chosen = plan(form, organizerCategoryId, vendorCategoryId);
  if (!chosen) return { ...state, error: t("portal.onboarding.does.required") };
  const api = await portalApi(language);
  let { orgId, legalEntityId } = state;
  if (!orgId) {
    const { data, error } = await api.POST("/v1/orgs", {
      body: {
        displayName: text(form, "name"),
        kind: chosen.kind,
        primaryCategoryId: chosen.categoryId,
        defaultLanguage: language,
        marketCode: "ET",
        capabilities: chosen.capabilities,
      },
    });
    if (!data) return { error: problemMessage(error, language) };
    orgId = data.id;
  }
  if (!legalEntityId) {
    const vat = text(form, "vatNumber");
    const tin = text(form, "tin");
    const { data, error } = await api.POST("/v1/orgs/{orgId}/legal-entities", {
      params: { path: { orgId } },
      body: {
        countryCode: "ET",
        entityType: text(form, "entityType") as "SOLE_PROPRIETOR",
        registeredName: text(form, "registeredName") || text(form, "name"),
        taxRegime: text(form, "taxRegime") as "TOT",
        ...(tin ? { tin } : {}),
        ...(vat ? { vatNumber: vat } : {}),
      },
    });
    if (!data) return { orgId, error: problemMessage(error, language) };
    legalEntityId = data.id;
  }
  // Someone who only sells tickets has no premises to show: each event names its own venue.
  if (!chosen.capabilities.includes("APPOINTMENTS") && !chosen.capabilities.includes("VENDOR")) {
    redirect(`/${language}/business/o/${orgId}/events`);
  }
  const { data, error } = await api.POST("/v1/orgs/{orgId}/locations", {
    params: { path: { orgId } },
    body: {
      name: text(form, "locationName") || text(form, "name"),
      legalEntityId,
      timezone: "Africa/Addis_Ababa",
      address: {
        countryCode: "ET",
        adminAreaId: text(form, "adminAreaId"),
        landmark: text(form, "landmark"),
      },
      serviceMode: "ON_PREMISES",
      onlineBooking: true,
      closedOnPublicHolidays: true,
    },
  });
  if (!data) return { orgId, legalEntityId, error: problemMessage(error, language) };
  const base = `/${language}/business/o/${orgId}`;
  if (chosen.capabilities.includes("VENDOR")) {
    // Event services have their own overview; a business that also takes appointments starts with its menu.
    const home = chosen.capabilities.includes("APPOINTMENTS")
      ? `${base}/services`
      : `${base}/vendors`;
    return { orgId, legalEntityId, done: { orgId, home } };
  }
  redirect(`${base}/services`);
}
