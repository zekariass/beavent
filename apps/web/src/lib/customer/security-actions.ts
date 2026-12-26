"use server";

import type { Schemas } from "@beavent/api-client";
import { createTranslator, isLanguage, parsePhone, type Language } from "@beavent/i18n";
import { revalidatePath } from "next/cache";
import { authProblemText, checkEmail, classifyAuthProblem } from "@/lib/customer/auth-problems";
import { customerApi, storeCustomerTokens } from "@/lib/customer/session";

// Account security on the public site: where the person is signed in, a new phone number or email, and the fresh
// one-time code (step-up) that changing them asks for. Everything is worded here in the reader's language, so a page
// shows `message` as it is.

export type Session = Schemas["Session"];
export type Contact = "phone" | "email";

type Failure = {
  ok: false;
  message: string;
  stepUp?: boolean;
  signedOut?: boolean;
  /** A code was sent to this number a moment ago: the seconds to wait before asking again, at most. */
  retryAfterSeconds?: number;
};
export type Done<T = null> = { ok: true; value: T } | Failure;

const lang = (language: string): Language => (isLanguage(language) ? language : "am");

const failure = (
  error: unknown,
  language: string,
  options: { subject?: Contact; checkingCode?: boolean } = {},
): Failure => {
  const l = lang(language);
  const problem = classifyAuthProblem(error, options.checkingCode);
  return {
    ok: false,
    message: authProblemText(error, createTranslator(l), l, options),
    ...(problem.kind === "stepUp" ? { stepUp: true } : {}),
    ...(problem.kind === "signedOut" ? { signedOut: true } : {}),
    ...(problem.retryAfterSeconds ? { retryAfterSeconds: problem.retryAfterSeconds } : {}),
  };
};

const SIGNED_OUT = (language: string): Failure => ({
  ok: false,
  signedOut: true,
  message: createTranslator(lang(language))("auth.problem.signedOut"),
});

/** The devices the person is signed in on, this one first. */
export async function loadSessions(language: string): Promise<Done<Session[]>> {
  const api = await customerApi(language);
  if (!api) return SIGNED_OUT(language);
  const { data, error } = await api
    .GET("/v1/me/sessions")
    .catch(() => ({ data: undefined, error: null }));
  if (!data)
    return error
      ? failure(error, language)
      : { ok: false, message: createTranslator(lang(language))("account.devices.error") };
  return { ok: true, value: [...data.items].sort((a, b) => Number(b.current) - Number(a.current)) };
}

/** Signs one device out, or every other one. This device is never signed out here (that is "Sign out"). */
export async function signOutDevices(
  language: string,
  target: { session: string } | "others",
): Promise<Done<{ count: number }>> {
  const t = createTranslator(lang(language));
  const api = await customerApi(language);
  if (!api) return SIGNED_OUT(language);
  const listed = await api.GET("/v1/me/sessions").catch(() => null);
  if (!listed?.data) return { ok: false, message: t("account.devices.actionError") };
  const victims =
    target === "others"
      ? listed.data.items.filter((s) => !s.current)
      : listed.data.items.filter((s) => s.id === target.session && !s.current);
  try {
    const results = await Promise.all(
      victims.map((s) =>
        api.DELETE("/v1/me/sessions/{sessionId}", { params: { path: { sessionId: s.id } } }),
      ),
    );
    if (results.some((r) => r.error))
      return { ok: false, message: t("account.devices.actionError") };
  } catch {
    return { ok: false, message: t("error.offline") };
  }
  revalidatePath(`/${language}/account/security`, "layout");
  return { ok: true, value: { count: victims.length } };
}

/** Sends a fresh code to the verified phone (or, without one, email) the person signs in with now. */
export async function sendStepUpCode(
  language: string,
): Promise<Done<{ challengeId: string; sentTo: string }>> {
  const t = createTranslator(lang(language));
  const api = await customerApi(language);
  if (!api) return SIGNED_OUT(language);
  const { data: me } = await api.GET("/v1/me").catch(() => ({ data: undefined }));
  if (!me) return { ok: false, message: t("error.generic") };
  const common = { purpose: "STEP_UP" as const, clientApp: "WEB_MARKETPLACE" as const, language };
  const body =
    me.phone && me.phoneVerified
      ? { ...common, phone: me.phone, channel: "SMS" as const }
      : me.email && me.emailVerified
        ? { ...common, email: me.email, channel: "EMAIL" as const }
        : null;
  if (!body) return { ok: false, message: t("mobile.stepUp.noContact") };
  try {
    const { data, error } = await api.POST("/v1/auth/otp/request", { body });
    if (!data) {
      const kind = classifyAuthProblem(error).kind;
      return kind === "generic"
        ? { ok: false, message: t("mobile.stepUp.sendError") }
        : failure(error, language);
    }
    return {
      ok: true,
      value: { challengeId: data.challengeId, sentTo: "phone" in body ? body.phone : body.email },
    };
  } catch {
    return { ok: false, message: t("error.offline") };
  }
}

/** Trades the code for the short-lived step-up session (the API rotates the refresh token, so both are kept). */
export async function confirmStepUp(
  language: string,
  challengeId: string,
  code: string,
): Promise<Done> {
  const t = createTranslator(lang(language));
  const api = await customerApi(language);
  if (!api) return SIGNED_OUT(language);
  try {
    const { data, error } = await api.POST("/v1/auth/step-up", {
      body: { challengeId, code: code.trim() },
    });
    if (!data) {
      const kind = classifyAuthProblem(error, true).kind;
      return kind === "wrongCode" || kind === "generic" || kind === "validation"
        ? { ok: false, message: t("mobile.stepUp.wrong") }
        : failure(error, language, { checkingCode: true });
    }
    await storeCustomerTokens(data.accessToken, data.refreshToken);
    return { ok: true, value: null };
  } catch {
    return { ok: false, message: t("error.offline") };
  }
}

export interface ChangeStarted {
  challengeId: string;
  resendAfter: string;
  codeLength: number;
  /** The value the code went to, as the API will take it (E.164 or a lower-cased address). */
  target: string;
}

/** Asks for the code to the NEW phone number or email. `stepUp` in the answer means a fresh code is needed first. */
export async function startContactChange(
  language: string,
  kind: Contact,
  raw: string,
  current: string | null,
): Promise<Done<ChangeStarted>> {
  const t = createTranslator(lang(language));
  let target: string;
  if (kind === "phone") {
    const typed = parsePhone(raw);
    if (!typed.ok) return { ok: false, message: t("account.phone.invalid") };
    if (typed.e164 === current) return { ok: false, message: t("account.phone.same") };
    target = typed.e164;
  } else {
    target = raw.trim().toLowerCase();
    const check = checkEmail(target);
    if (check === "plus") return { ok: false, message: t("account.email.plus") };
    if (check === "invalid") return { ok: false, message: t("account.email.invalid") };
    if (target === current?.toLowerCase()) return { ok: false, message: t("account.email.same") };
  }
  const api = await customerApi(language);
  if (!api) return SIGNED_OUT(language);
  const body = { language: lang(language) === "am" ? "am" : "en" };
  try {
    const { data, error } =
      kind === "phone"
        ? await api.POST("/v1/me/phone-change", { body: { phone: target, ...body } })
        : await api.POST("/v1/me/email-change", { body: { email: target, ...body } });
    if (!data) {
      if (kind === "email" && classifyAuthProblem(error).kind === "forbidden") {
        const { data: me } = await api.GET("/v1/me");
        if (me && !me.phoneVerified) return { ok: false, message: t("account.email.needsPhone") };
      }
      return failure(error, language, { subject: kind });
    }
    return {
      ok: true,
      value: {
        challengeId: data.challengeId,
        resendAfter: data.resendAfter,
        codeLength: data.codeLength ?? 6,
        target,
      },
    };
  } catch {
    return { ok: false, message: t("error.offline") };
  }
}

export interface ChangeDone {
  otherSessionsEnded: number;
  heldUntil?: string;
}

/** Checks the code that went to the new value; only then does anything change. */
export async function confirmContactChange(
  language: string,
  kind: Contact,
  challengeId: string,
  code: string,
): Promise<Done<ChangeDone>> {
  const t = createTranslator(lang(language));
  const api = await customerApi(language);
  if (!api) return SIGNED_OUT(language);
  const body = { challengeId, code: code.trim() };
  try {
    const { data, error } =
      kind === "phone"
        ? await api.POST("/v1/me/phone-change/confirm", { body })
        : await api.POST("/v1/me/email-change/confirm", { body });
    if (!data) {
      return failure(error, language, { subject: kind, checkingCode: true });
    }
    revalidatePath(`/${language}/account/security`, "layout");
    return {
      ok: true,
      value: {
        otherSessionsEnded: data.otherSessionsEnded,
        heldUntil: data.sensitiveActionsHeldUntil,
      },
    };
  } catch {
    return { ok: false, message: t("error.offline") };
  }
}
