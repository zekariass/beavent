"use client";

import { useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { setSaved } from "@/lib/customer/saved-actions";
import { translator } from "@/lib/i18n";

/**
 * The heart (C-3): saves a place, or takes it off the list. Signed out, it opens the sign-in right there and saves
 * once the person is in (DD10). Optimistic: the heart changes at once and goes back if saving failed.
 */
export function SaveButton({
  language,
  locationId,
  name,
  saved: initial,
  signedIn,
  className = "",
  pill = false,
}: {
  language: Language;
  locationId: string;
  /** The place's name, for the screen reader ("Save Abeba Beauty"). */
  name: string;
  saved: boolean;
  signedIn: boolean;
  className?: string;
  /** On a photo: the heart sits in a round raised chip (the touch area stays 48 px). */
  pill?: boolean;
}) {
  const t = translator(language);
  const [saved, setLocal] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [, start] = useTransition();

  const apply = (next: boolean) => {
    setLocal(next);
    setFailed(false);
    start(async () => {
      const result = await setSaved(language, locationId, next);
      if (!result.ok) {
        setLocal(!next);
        if (result.signedOut) setAsking(true);
        else setFailed(true);
      }
    });
  };

  return (
    <span className={`inline-flex flex-col items-end ${className}`}>
      <button
        type="button"
        aria-pressed={saved}
        aria-label={`${saved ? t("save.remove") : t("save.add")}: ${name}`}
        onClick={() => (signedIn ? apply(!saved) : setAsking(true))}
        className={`inline-flex size-12 items-center justify-center rounded-full text-fg focus-visible:outline-2 focus-visible:outline-focus ${pill ? "" : "hover:bg-surface"}`}
      >
        <span
          className={`inline-flex items-center justify-center rounded-full ${
            pill ? "size-9 bg-surface-raised" : "size-12"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            aria-hidden="true"
            fill={saved ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
            className={saved ? "text-primary" : ""}
          >
            <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
          </svg>
        </span>
      </button>
      {failed ? (
        <span role="alert" className="bv-type-caption text-danger">
          {t("results.moreError")}
        </span>
      ) : null}
      {asking ? (
        <div className="absolute end-0 top-12 z-20 w-72 rounded-md border border-border-strong bg-surface-raised p-4">
          <p className="bv-type-label mb-3 text-fg">{t("save.signInHint")}</p>
          <PhoneSignIn
            language={language}
            onSignedIn={() => {
              setAsking(false);
              apply(true);
            }}
          />
        </div>
      ) : null}
    </span>
  );
}
