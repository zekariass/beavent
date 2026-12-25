"use server";

import type { Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";

type Refused = { ok: false; message: string };

/** The free times the desk can offer a waiting entry: seven days from `from` (today when left out). */
export async function waitlistTimes(
  language: string,
  orgId: string,
  entryId: string,
  from?: string,
): Promise<{ ok: true; times: Schemas["WaitlistDeskTimes"] } | Refused> {
  try {
    const api = await portalApi(language);
    const { data, error } = await api.GET("/v1/orgs/{orgId}/waitlist/{entryId}/times", {
      params: { path: { orgId, entryId }, query: from ? { from } : {} },
    });
    if (!data) return { ok: false, message: problemMessage(error, language) };
    return { ok: true, times: data };
  } catch (error) {
    return { ok: false, message: problemMessage(error, language) };
  }
}

/** Offers the waiting person a time by hand: held for them and sent like the waitlist's own offers. */
export async function offerWaitlistTime(
  language: string,
  orgId: string,
  entryId: string,
  start: string,
  staffId: string,
): Promise<{ ok: true; entry: Schemas["WaitlistEntry"] } | Refused> {
  try {
    const api = await portalApi(language);
    const { data, error } = await api.POST("/v1/orgs/{orgId}/waitlist/{entryId}/offer", {
      params: { path: { orgId, entryId } },
      body: { start, staffId },
    });
    if (!data) return { ok: false, message: problemMessage(error, language) };
    revalidatePath(`/${language}/business/o/${orgId}/calendar/waitlist`);
    return { ok: true, entry: data };
  } catch (error) {
    return { ok: false, message: problemMessage(error, language) };
  }
}
