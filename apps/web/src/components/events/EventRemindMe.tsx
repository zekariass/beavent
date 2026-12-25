"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { Notice, primaryClass, quietClass } from "@/components/events/ui";
import { cancelReminder, remindMe, type EventReminder } from "@/lib/events/waitlist-actions";

/**
 * "Remind me" before ticket sales open (frame M-EV-04 on the web): one message when they do. Signed out, the sign-in
 * is inline (DD10) and the reminder is set once signed in.
 */
export function EventRemindMe({
  language,
  organizer,
  event,
  reminder,
  signedIn,
}: {
  language: Language;
  organizer: string;
  event: string;
  /** The person's active reminder for this event, if any. */
  reminder: EventReminder | null;
  signedIn: boolean;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const [current, setCurrent] = useState<EventReminder | null>(reminder);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const set = () =>
    start(async () => {
      setError(null);
      setNote(null);
      const r = await remindMe(language, organizer, event);
      if (r.ok) setCurrent(r.value);
      else if (r.code === "UNAUTHENTICATED") setAsking(true);
      else setError(r.message || t("booking.error"));
    });
  const cancel = (id: string) =>
    start(async () => {
      setError(null);
      const r = await cancelReminder(language, id);
      if (r.ok) {
        setCurrent(null);
        setNote(t("event-waitlist.remind.cancelled"));
        router.refresh();
      } else setError(r.message || t("booking.error"));
    });

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3">
      {error ? (
        <Notice tone="danger" alert>
          {error}
        </Notice>
      ) : null}
      {current ? (
        <>
          <p role="status" className="bv-type-body text-fg">
            {t("event-waitlist.reminded")}
          </p>
          <button
            type="button"
            className={quietClass}
            disabled={pending}
            onClick={() => cancel(current.id)}
          >
            {t("event-waitlist.remind.cancel")}
          </button>
        </>
      ) : asking && !signedIn ? (
        <div className="flex flex-col gap-3">
          <p className="bv-type-body text-fg">{t("event-waitlist.remind.signIn")}</p>
          <PhoneSignIn language={language} onSignedIn={set} />
        </div>
      ) : (
        <>
          {note ? (
            <p role="status" className="bv-type-body text-fg-muted">
              {note}
            </p>
          ) : (
            <p className="bv-type-body text-fg-muted">{t("event-waitlist.remind.body")}</p>
          )}
          <button
            type="button"
            className={`${primaryClass} self-start`}
            disabled={pending}
            onClick={() => (signedIn ? set() : setAsking(true))}
          >
            {t("event-waitlist.remind")}
          </button>
        </>
      )}
    </div>
  );
}
