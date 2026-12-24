"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import {
  askErrors,
  dualDayLine,
  EVENT_TYPES,
  MAX_VENDORS_PER_REQUEST,
  quoteRequestsPath,
  requestBody,
  type AskForm as Form,
  type VendorCard,
} from "@beavent/venue/vendors";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { inputClass, Notice, primaryClass } from "@/components/events/ui";
import { translator } from "@/lib/i18n";
import { otherVendors, sendQuoteRequest } from "@/lib/vendors/actions";
import { failureText } from "@/lib/vendors/message";

const chip =
  "bv-type-label inline-flex min-h-12 cursor-pointer items-center rounded-full border px-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus";

/**
 * Ask for a quote: what the event is, when, how many guests, where, an optional budget and notes, sent to this vendor
 * and, if the person likes, a few more of the same kind. Nothing is paid until a quote is accepted. The sign-in is
 * inline (DD10): what was typed stays, and the request goes as soon as the person is in.
 */
export function AskForm({
  language,
  vendor,
  category,
  areaCode,
  areaId,
  initial,
  today,
  maxDay,
  signedIn: signedInAtStart,
}: {
  language: Language;
  vendor: { id: string; name: string };
  /** The category's code. */
  category: string;
  /** The area chosen in the list (its code, to find other vendors; its id, for the request). */
  areaCode?: string;
  areaId?: string;
  initial: { eventOn: string; guests: string };
  /** The vendor's local today and the last day an event can be asked for (`YYYY-MM-DD`). */
  today: string;
  maxDay: string;
  signedIn: boolean;
}) {
  const t = translator(language);
  const router = useRouter();
  const [form, setForm] = useState<Form>({
    eventType: "WEDDING",
    eventOn: initial.eventOn,
    guests: initial.guests,
    place: "",
    budget: "",
    notes: "",
  });
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const [tried, setTried] = useState(false);
  const [signedIn, setSignedIn] = useState(signedInAtStart);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [others, setOthers] = useState<VendorCard[] | null>(null);
  const [extra, setExtra] = useState<readonly string[]>([]);
  const errors = tried ? askErrors(form, today, maxDay) : {};

  // Other vendors of the same kind that fit the date and the guests (debounced: the guests change with every key).
  const guestsNumber = Number(form.guests.replace(/[,\s]/g, ""));
  const guestsOk = Number.isInteger(guestsNumber) && guestsNumber >= 1;
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void otherVendors(
        language,
        category,
        {
          date: form.eventOn >= today && form.eventOn <= maxDay ? form.eventOn : undefined,
          guests: guestsOk ? guestsNumber : undefined,
          area: areaCode,
        },
        vendor.id,
      ).then((found) => !cancelled && setOthers(found ?? []));
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    language,
    category,
    form.eventOn,
    guestsNumber,
    guestsOk,
    areaCode,
    vendor.id,
    today,
    maxDay,
  ]);
  // A vendor that no longer fits the date or the guests drops out of the chosen ones.
  const chosen = extra.filter((id) => others?.some((v) => v.id === id));
  const count = 1 + chosen.length;

  const send = (justSignedIn = false) => {
    setTried(true);
    setProblem(null);
    if (Object.keys(askErrors(form, today, maxDay)).length > 0) return;
    if (!signedIn && !justSignedIn) {
      setSigningIn(true);
      return;
    }
    start(async () => {
      const result = await sendQuoteRequest(
        language,
        requestBody(form, category, [vendor.id, ...chosen], areaId),
      );
      if (result.ok) {
        router.push(
          `${quoteRequestsPath(language, result.value.id)}?sent=${result.value.vendors.length}`,
        );
        return;
      }
      if (result.status === 401) {
        setSignedIn(false);
        setSigningIn(true);
        return;
      }
      setProblem(
        failureText(result, t, language, {
          409: t("eventServices.ask.error.refused"),
          ...(count > MAX_VENDORS_PER_REQUEST
            ? { 400: t("eventServices.ask.error.tooMany", { max: MAX_VENDORS_PER_REQUEST }) }
            : {}),
        }),
      );
    });
  };
  // The sign-in finished in the panel below: send what was written.
  const sendAfterSignIn = useRef(send);
  useEffect(() => {
    sendAfterSignIn.current = send;
  });

  const message = (key: "eventOn" | "guests" | "place" | "budget") =>
    errors[key] ? t(errors[key]) : undefined;
  const field = (key: "eventOn" | "guests" | "place" | "budget") => ({
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `ask-${key}-error` : undefined,
  });
  const error = (key: "eventOn" | "guests" | "place" | "budget") =>
    message(key) ? (
      <span id={`ask-${key}-error`} role="alert" className="bv-type-caption text-danger">
        {message(key)}
      </span>
    ) : null;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="flex flex-col gap-6"
    >
      <p className="bv-type-body max-w-prose text-fg-muted">
        {count > 1
          ? t("eventServices.ask.introMany", { count })
          : t("eventServices.ask.intro", { name: vendor.name })}
      </p>

      <fieldset className="flex flex-col gap-2">
        <legend className="bv-type-title2 mb-2 text-fg">{t("eventServices.ask.event")}</legend>
        <div className="flex flex-wrap gap-2">
          {EVENT_TYPES.map((type) => (
            <label
              key={type}
              className={`${chip} ${
                form.eventType === type
                  ? "border-primary bg-primary-subtle text-fg"
                  : "border-border-strong bg-surface-raised text-fg hover:border-primary"
              }`}
            >
              <input
                type="radio"
                name="eventType"
                value={type}
                checked={form.eventType === type}
                onChange={() => set({ eventType: type })}
                className="sr-only"
              />
              {t(`eventType.${type}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-6 sm:grid-cols-2">
        <label className="flex flex-col gap-2">
          <span className="bv-type-label text-fg">{t("eventServices.ask.date")}</span>
          <input
            type="date"
            min={today}
            max={maxDay}
            value={form.eventOn}
            onChange={(e) => set({ eventOn: e.target.value })}
            className={inputClass}
            {...field("eventOn")}
          />
          {form.eventOn ? (
            <span className="bv-type-caption text-fg-muted">
              {dualDayLine(form.eventOn, language)}
            </span>
          ) : (
            <span className="bv-type-caption text-fg-muted">{t("vendorsWeb.ask.dateHint")}</span>
          )}
          {error("eventOn")}
        </label>
        <label className="flex flex-col gap-2">
          <span className="bv-type-label text-fg">{t("eventServices.ask.guests")}</span>
          <input
            inputMode="numeric"
            maxLength={6}
            value={form.guests}
            onChange={(e) => set({ guests: e.target.value })}
            className={inputClass}
            {...field("guests")}
          />
          {error("guests")}
        </label>
      </div>

      <label className="flex flex-col gap-2">
        <span className="bv-type-label text-fg">{t("eventServices.ask.where")}</span>
        <input
          value={form.place}
          maxLength={200}
          onChange={(e) => set({ place: e.target.value })}
          className={inputClass}
          {...field("place")}
        />
        <span className="bv-type-caption text-fg-muted">{t("eventServices.ask.whereHelper")}</span>
        {error("place")}
      </label>

      <label className="flex flex-col gap-2 sm:max-w-xs">
        <span className="bv-type-label text-fg">{t("eventServices.ask.budget")}</span>
        <input
          inputMode="decimal"
          maxLength={12}
          value={form.budget}
          onChange={(e) => set({ budget: e.target.value })}
          className={inputClass}
          {...field("budget")}
        />
        <span className="bv-type-caption text-fg-muted">{t("eventServices.ask.budgetHelper")}</span>
        {error("budget")}
      </label>

      <label className="flex max-w-prose flex-col gap-2">
        <span className="bv-type-label text-fg">{t("eventServices.ask.notes")}</span>
        <textarea
          value={form.notes}
          maxLength={1000}
          rows={4}
          onChange={(e) => set({ notes: e.target.value })}
          className="bv-type-body rounded-md border border-border-strong bg-surface-raised px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-focus"
        />
      </label>

      {others && others.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="bv-type-title2 text-fg">{t("eventServices.ask.more")}</legend>
          <p className="bv-type-caption text-fg-muted">
            {t("eventServices.ask.moreBody", { max: MAX_VENDORS_PER_REQUEST })}
          </p>
          <ul className="divide-y divide-border border-y border-border">
            {others.map((other) => {
              const on = chosen.includes(other.id);
              const full = !on && count >= MAX_VENDORS_PER_REQUEST;
              return (
                <li key={other.id}>
                  <label
                    className={`flex min-h-14 cursor-pointer items-center gap-3 py-2 ${full ? "opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={full}
                      onChange={() =>
                        setExtra(
                          on ? chosen.filter((id) => id !== other.id) : [...chosen, other.id],
                        )
                      }
                      className="size-5 shrink-0 accent-primary"
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="bv-type-body text-fg">{other.name}</span>
                      <span className="bv-type-caption text-fg-muted">
                        {[other.area, other.rating ? other.rating.toFixed(1) : undefined]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="bv-type-caption text-fg-muted">
            {t("eventServices.ask.moreCount", { count, max: MAX_VENDORS_PER_REQUEST })}
          </p>
        </fieldset>
      ) : others && (form.eventOn || guestsOk) ? (
        <p className="bv-type-caption text-fg-muted">{t("eventServices.ask.moreNone")}</p>
      ) : null}

      {problem ? (
        <Notice tone="danger" alert>
          {problem}
        </Notice>
      ) : null}

      {signingIn && !signedIn ? (
        <section className="flex flex-col gap-3 border-t border-border pt-6" aria-live="polite">
          <h2 className="bv-type-title1 text-fg">{t("eventServices.ask.signIn.title")}</h2>
          <p className="bv-type-body max-w-prose text-fg-muted">
            {t("eventServices.ask.signIn.body")}
          </p>
          <PhoneSignIn
            language={language}
            onSignedIn={() => {
              setSignedIn(true);
              setSigningIn(false);
              sendAfterSignIn.current(true);
            }}
          />
        </section>
      ) : (
        <div className="flex">
          <button type="submit" disabled={pending} className={primaryClass}>
            {pending ? t("vendorsWeb.ask.sending") : t("eventServices.ask.send")}
          </button>
        </div>
      )}
    </form>
  );
}
