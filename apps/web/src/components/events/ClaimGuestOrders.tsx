"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Notice, inputClass, quietClass, secondaryClass, useOnline } from "@/components/events/ui";
import { claimGuestOrders, sendClaimCode } from "@/lib/events/actions";

/**
 * After signing in: moves the orders bought as a guest into the account. The person proves the phone number they
 * bought with by a code sent to it (purpose CLAIM_GUEST_ORDERS); every unclaimed guest order of that number is theirs
 * afterwards and the keys kept on this browser are let go.
 */
export function ClaimGuestOrders({
  language,
  intro,
  onClaimed,
}: {
  language: Language;
  /** The sentence that offers it. */
  intro: string;
  /** Called with how many orders moved; the parent may re-render without this component, so it can keep the answer. */
  onClaimed?: (count: number) => void;
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<{ id: string; phone: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<number | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    const r = await sendClaimCode(language, phone).catch(() => null);
    setBusy(false);
    if (r?.ok) setChallenge({ id: r.value.challengeId, phone: r.value.phone });
    else
      setError(
        r?.code === "RATE_LIMITED"
          ? t("events.checkout.error.rate")
          : r?.code === "PHONE_INVALID"
            ? t("phone.invalid")
            : t("events.claim.error"),
      );
  };
  const confirm = async () => {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    const r = await claimGuestOrders(language, challenge.id, code).catch(() => null);
    setBusy(false);
    if (r?.ok) {
      setClaimed(r.value.claimed);
      onClaimed?.(r.value.claimed);
      router.refresh();
    } else setError(t("events.claim.error"));
  };

  if (claimed !== null)
    return <Notice tone="success">{t("events.claim.done", { count: claimed })}</Notice>;

  return (
    <Notice tone="info">
      <p>{intro}</p>
      {open ? (
        <div className="flex w-full max-w-md flex-col gap-3">
          <p className="bv-type-caption text-fg-muted">{t("events.claim.intro")}</p>
          {error ? (
            <p role="alert" className="bv-type-body text-fg">
              {error}
            </p>
          ) : null}
          {challenge ? (
            <>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">
                  {t("events.claim.code", { phone: challenge.phone })}
                </span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  className={inputClass}
                />
              </label>
              <button
                type="button"
                className={secondaryClass}
                disabled={busy || !online || code.trim().length < 4}
                onClick={() => void confirm()}
              >
                {t("events.claim.confirm")}
              </button>
            </>
          ) : (
            <>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">{t("events.claim.phone")}</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="09…"
                  className={inputClass}
                />
              </label>
              <button
                type="button"
                className={secondaryClass}
                disabled={busy || !online || phone.trim().length < 9}
                onClick={() => void send()}
              >
                {t("events.claim.send")}
              </button>
            </>
          )}
        </div>
      ) : (
        <button type="button" className={quietClass} onClick={() => setOpen(true)}>
          {t("events.claim.open")}
        </button>
      )}
    </Notice>
  );
}
