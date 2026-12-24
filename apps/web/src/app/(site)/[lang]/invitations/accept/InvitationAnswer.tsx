"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  buttonClass,
  dangerButtonClass,
  FormMessage,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { acceptInvitation, declineInvitation, type AnswerResult } from "./actions";

/** Accept or decline, for the person the invitation was sent to. Declining asks once more first. */
export function InvitationAnswer({
  language,
  token,
  business,
  appOnly,
}: {
  language: Language;
  token: string;
  business: string;
  appOnly: boolean;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();

  const settle = (result: AnswerResult) => {
    if (result.ok || result.reason === "gone") {
      // The page reads the invitation again and shows where it stands now.
      router.refresh();
      return;
    }
    setError(t(result.reason === "limit" ? "invite.error.limit" : "invite.error.answer"));
  };

  if (confirming) {
    return (
      <div className="flex flex-col gap-4" role="group" aria-labelledby="invite-decline-title">
        <h2 id="invite-decline-title" className="bv-type-title2">
          {t("invite.decline.title")}
        </h2>
        <p className="bv-type-body text-fg-muted">{t("invite.decline.body", { business })}</p>
        <FormMessage error={error} />
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={pending}
            className={`${dangerButtonClass} flex-1`}
            onClick={() =>
              start(async () => {
                setError(undefined);
                settle(await declineInvitation(language, token));
              })
            }
          >
            {t("invite.decline.confirm")}
          </button>
          <button
            type="button"
            disabled={pending}
            className={`${secondaryButtonLargeClass} flex-1`}
            onClick={() => {
              setError(undefined);
              setConfirming(false);
            }}
          >
            {t("invite.decline.back")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {appOnly ? <p className="bv-type-body text-fg-muted">{t("invite.page.appOnly")}</p> : null}
      <FormMessage error={error} />
      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          disabled={pending}
          className={`${buttonClass} flex-1`}
          onClick={() =>
            start(async () => {
              setError(undefined);
              settle(await acceptInvitation(language, token, appOnly));
            })
          }
        >
          {t("invite.page.accept")}
        </button>
        <button
          type="button"
          disabled={pending}
          className={`${secondaryButtonLargeClass} flex-1`}
          onClick={() => {
            setError(undefined);
            setConfirming(true);
          }}
        >
          {t("invite.page.decline")}
        </button>
      </div>
    </div>
  );
}
