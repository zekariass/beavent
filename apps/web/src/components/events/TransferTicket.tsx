"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  inputClass,
  Notice,
  primaryClass,
  quietClass,
  quietDangerClass,
  secondaryClass,
  useOnline,
} from "@/components/events/ui";
import { cancelTransfer, offerTicket, type Ticket, type TicketMode } from "@/lib/events/tickets";

type Way = "phone" | "email";

/**
 * Giving a ticket to someone else (E-13), on the ticket page: why it cannot be, or the form (a phone number or an email
 * address), or the offer that is waiting with "cancel". Nothing here ever sees the new code; the recipient's link carries
 * it. Offline, the action says so instead of failing.
 */
export function TransferTicket({
  language,
  mode,
  ticket,
}: {
  language: Language;
  mode: TicketMode;
  ticket: Ticket;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<Way>("phone");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const waiting = ticket.transfer;

  if (waiting) {
    const prefs = {
      ...defaultDisplayPreferences(calendarLanguage(language)),
      timeZone: ticket.event.timezone,
    };
    const time = `${formatDualDate(waiting.expiresAt, prefs).primary}, ${formatDualTime(waiting.expiresAt, prefs).primary}`;
    return (
      <section className="flex flex-col gap-3 rounded-xl bg-surface px-4 py-4">
        <h2 className="bv-type-title2 text-fg">
          {t("events.transfer.sent.title", { to: waiting.to })}
        </h2>
        <p className="bv-type-body text-fg-muted">{t("events.transfer.sent.body", { time })}</p>
        {error ? (
          <p role="alert" className="bv-type-body text-danger">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className={quietDangerClass}
          disabled={pending || !online}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await cancelTransfer(language, mode, ticket.orderId, waiting.id).catch(
                () => null,
              );
              if (r?.ok) router.refresh();
              else setError(t("events.transfer.error.generic"));
            })
          }
        >
          {t("events.transfer.cancel")}
        </button>
      </section>
    );
  }

  if (ticket.transferBlocked) {
    // A ticket that was scanned says so above already; one that is no longer valid is not the person's to give.
    if (ticket.transferBlocked === "USED" || ticket.transferBlocked === "NOT_VALID") return null;
    return (
      <p className="bv-type-caption text-fg-muted">
        {t(`events.transfer.blocked.${ticket.transferBlocked}`)}
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        className={`${secondaryClass} self-start`}
        onClick={() => setOpen(true)}
      >
        {t("events.transfer.action")}
      </button>
    );
  }

  const refusal = (code: string | undefined, status?: string): string => {
    if (code === "RATE_LIMITED") return t("events.transfer.error.rate");
    if (code === "CONFLICT") return t("events.transfer.error.pending");
    if (code === "PHONE_INVALID") return t("phone.invalid");
    if (code === "VALIDATION_FAILED")
      return t(way === "phone" ? "events.transfer.error.phone" : "events.transfer.error.email");
    if (code === "CONSTRAINT_VIOLATION" && status) return status;
    return t("events.transfer.error.generic");
  };

  const send = () =>
    start(async () => {
      setError(null);
      const r = await offerTicket(
        language,
        mode,
        { id: ticket.id, orderId: ticket.orderId },
        way === "phone" ? { phone: value } : { email: value },
      ).catch(() => null);
      if (r?.ok) {
        setOpen(false);
        setValue("");
        router.refresh();
      } else if (r) {
        // A refusal that names a rule (yourself, the date started …) arrives with its own sentence from the API.
        setError(
          refusal(r.code, r.code === "CONSTRAINT_VIOLATION" ? selfOrRule(r.message, t) : undefined),
        );
      } else setError(t("events.transfer.error.generic"));
    });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <h2 className="bv-type-title2 text-fg">{t("events.transfer.title")}</h2>
      <p className="bv-type-body text-fg-muted">{t("events.transfer.intro")}</p>
      <div
        className="flex gap-1 rounded-lg bg-surface p-1"
        role="group"
        aria-label={t("events.transfer.title")}
      >
        {(["phone", "email"] as const).map((w) => (
          <button
            key={w}
            type="button"
            aria-pressed={way === w}
            onClick={() => {
              setWay(w);
              setValue("");
              setError(null);
            }}
            className={`bv-type-label inline-flex min-h-12 flex-1 items-center justify-center rounded-lg ${
              way === w
                ? "bg-background text-fg ring-1 ring-border-strong"
                : "text-fg-muted hover:text-fg"
            }`}
          >
            {t(w === "phone" ? "events.transfer.byPhone" : "events.transfer.byEmail")}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-2">
        <span className="bv-type-label text-fg">
          {t(way === "phone" ? "events.transfer.phone" : "events.transfer.email")}
        </span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          type={way === "phone" ? "tel" : "email"}
          inputMode={way === "phone" ? "tel" : "email"}
          autoComplete="off"
          required
          maxLength={254}
          aria-describedby={way === "phone" ? "transfer-phone-hint" : undefined}
          className={inputClass}
        />
        {way === "phone" ? (
          <span id="transfer-phone-hint" className="bv-type-caption text-fg-muted">
            {t("events.transfer.phoneHint")}
          </span>
        ) : null}
      </label>
      {error ? (
        <Notice tone="danger" alert>
          <p>{error}</p>
        </Notice>
      ) : null}
      {!online ? (
        <Notice tone="info">
          <p>{t("events.transfer.offline")}</p>
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          className={primaryClass}
          disabled={pending || !online || !value.trim()}
        >
          {t("events.transfer.send")}
        </button>
        <button type="button" className={quietClass} onClick={() => setOpen(false)}>
          {t("events.transfer.notNow")}
        </button>
      </div>
    </form>
  );
}

/** The API's own sentence for a refusal about a rule; "yourself" has a translated one. */
function selfOrRule(message: string, t: ReturnType<typeof createTranslator>): string {
  return /yourself/i.test(message)
    ? t("events.transfer.error.self")
    : message || t("events.transfer.error.generic");
}
