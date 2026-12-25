"use server";

import type { Schemas } from "@beavent/api-client";
import {
  apiWithToken,
  needsName,
  problemCode,
  problemMessage,
  publicApi,
  saveName,
} from "@/lib/customer/session";
import { phoneFrom } from "@/lib/phone";

// The widget works where third-party cookies are blocked, so nothing here reads or writes a cookie. Times and holds are
// public calls (they need no sign-in); the phone code signs the person in for this one booking and the access token
// lives in the widget's memory until the booking is done (then the session is ended). The refresh token is never handed
// out. Availability, holds and codes are the same calls, with the same limits, as the booking page of the site.
import * as site from "@/app/(site)/[lang]/b/[business]/[location]/book/actions";

export type ItemChoice = site.ItemChoice;

/** Bookable start times between two local dates (public: no sign-in, the site's availability limits). */
export async function findTimes(
  ...args: Parameters<typeof site.findTimes>
): ReturnType<typeof site.findTimes> {
  return site.findTimes(...args);
}

/** Holds the chosen start for a few minutes (public, the site's hold limits per address). */
export async function holdTime(
  ...args: Parameters<typeof site.holdTime>
): ReturnType<typeof site.holdTime> {
  return site.holdTime(...args);
}

/** Lets go of a hold when the person goes back to choose another time. */
export async function releaseHold(...args: Parameters<typeof site.releaseHold>): Promise<void> {
  return site.releaseHold(...args);
}

export type Failure = { ok: false; code?: string; message: string };

/** Sends the one-time code for the booking (same call and limits as inline sign-in on the site). */
export async function requestCode(
  language: string,
  rawPhone: string,
): Promise<{ ok: true; challengeId: string; phone: string } | Failure> {
  const typed = phoneFrom(language, rawPhone);
  if (!typed.ok) return typed;
  const phone = typed.phone;
  const { data, error } = await publicApi(language).POST("/v1/auth/otp/request", {
    body: { phone, purpose: "SIGN_IN", channel: "SMS", clientApp: "WEB_MARKETPLACE", language },
  });
  if (!data)
    return { ok: false, code: problemCode(error), message: problemMessage(error, language) };
  return { ok: true, challengeId: data.challengeId, phone };
}

/** Checks the code; the access token goes to the widget (memory only), the refresh token goes nowhere. */
export async function verifyCode(
  language: string,
  challengeId: string,
  code: string,
): Promise<{ ok: true; accessToken: string } | Failure> {
  const { data, error } = await publicApi().POST("/v1/auth/otp/verify", {
    body: { challengeId, code: code.trim() },
  });
  if (!data)
    return { ok: false, code: problemCode(error), message: problemMessage(error, language) };
  return { ok: true, accessToken: data.accessToken };
}

export interface Booked {
  appointment: Schemas["Appointment"];
  /** Where to pay the deposit (the provider's page), when one is due. */
  payUrl: string | null;
}

/**
 * Books the held time as the person who proved their phone. Someone without a name on file gets `NAME_NEEDED` and
 * books again with `givenName`. When the booking is made the session ends: the widget keeps nothing.
 */
export async function bookEmbedded(
  language: string,
  accessToken: string,
  input: {
    locationId: string;
    holdId: string;
    holderKey: string;
    note?: string;
    marketingWording?: string;
    givenName?: string;
    fatherName?: string;
  },
): Promise<({ ok: true } & Booked) | Failure> {
  const api = apiWithToken(accessToken, language);
  if (input.givenName?.trim()) {
    const problem = await saveName(api, input.givenName, input.fatherName ?? "");
    if (problem)
      return { ok: false, code: problemCode(problem), message: problemMessage(problem, language) };
  } else if (await needsName(api)) {
    return { ok: false, code: "NAME_NEEDED", message: "" };
  }
  const { data, error } = await api.POST("/v1/me/appointments", {
    body: {
      locationId: input.locationId,
      holdId: input.holdId,
      holderKey: input.holderKey,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      ...(input.marketingWording
        ? { marketingAgreement: { agreed: true, wording: input.marketingWording } }
        : {}),
    },
  });
  if (!data)
    return { ok: false, code: problemCode(error), message: problemMessage(error, language) };
  let payUrl: string | null = null;
  if (data.status === "PENDING_PAYMENT") {
    const payment = await api.POST("/v1/me/appointments/{appointmentId}/payment", {
      params: { path: { appointmentId: data.id } },
      body: { language },
    });
    payUrl = payment.data?.redirectUrl ?? null;
  }
  await api.POST("/v1/auth/logout", { body: { allSessions: false } }).catch(() => null);
  return { ok: true, appointment: data, payUrl };
}
