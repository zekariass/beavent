"use server";

import type { Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import type { Result } from "@/lib/customer/actions";
import { customerApi, problemCode, problemMessage } from "@/lib/customer/session";

export type EventWaitlistEntry = Schemas["EventWaitlistEntry"];
export type EventReminder = Schemas["EventReminder"];

const fail = (language: string, error: unknown): { ok: false; code?: string; message: string } => ({
  ok: false,
  code: problemCode(error),
  message: problemMessage(error, language),
});
const signedOut = { ok: false as const, code: "UNAUTHENTICATED", message: "" };

/** A place on the waitlist of a sold-out ticket type (signed in; the consent to be told is required). */
export async function joinEventWaitlist(
  language: string,
  input: {
    organizer: string;
    event: string;
    occurrenceId: string;
    ticketTypeId: string;
    quantity: number;
    consent: boolean;
  },
): Promise<Result<EventWaitlistEntry>> {
  const api = await customerApi(language);
  if (!api) return signedOut;
  const { data, error } = await api.POST("/v1/me/event-waitlist", {
    body: {
      organizerSlug: input.organizer,
      eventSlug: input.event,
      occurrenceId: input.occurrenceId,
      ticketTypeId: input.ticketTypeId,
      quantity: input.quantity,
      consent: input.consent,
    },
  });
  if (!data) return fail(language, error);
  revalidatePath(`/${language}/e/${input.organizer}/${input.event}`);
  return { ok: true, value: data };
}

/** Leaving the waitlist: an open offer is let go to the next person. */
export async function leaveEventWaitlist(language: string, entryId: string): Promise<Result<null>> {
  const api = await customerApi(language);
  if (!api) return signedOut;
  const { error, response } = await api.DELETE("/v1/me/event-waitlist/{entryId}", {
    params: { path: { entryId } },
  });
  if (!response.ok) return fail(language, error);
  revalidatePath(`/${language}/account/bookings`);
  return { ok: true, value: null };
}

/** "Remind me": one message when tickets go on sale. */
export async function remindMe(
  language: string,
  organizer: string,
  event: string,
): Promise<Result<EventReminder>> {
  const api = await customerApi(language);
  if (!api) return signedOut;
  const { data, error } = await api.POST("/v1/me/event-reminders", {
    body: { organizerSlug: organizer, eventSlug: event },
  });
  if (!data) return fail(language, error);
  revalidatePath(`/${language}/e/${organizer}/${event}`);
  return { ok: true, value: data };
}

export async function cancelReminder(language: string, reminderId: string): Promise<Result<null>> {
  const api = await customerApi(language);
  if (!api) return signedOut;
  const { error, response } = await api.DELETE("/v1/me/event-reminders/{reminderId}", {
    params: { path: { reminderId } },
  });
  if (!response.ok) return fail(language, error);
  return { ok: true, value: null };
}
