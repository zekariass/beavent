"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Language } from "@beavent/i18n";
import { InboxBell, INBOX_EVENT } from "@/components/customer/InboxBell";
import { inboxUnreadCount } from "@/lib/customer/inbox-actions";
import { translator } from "@/lib/i18n";

const link =
  "bv-type-label inline-flex min-h-12 items-center rounded-md px-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-focus";

/**
 * The account end of the header. Pages that use the header stay static, so who is signed in is read in the browser:
 * "Sign in" (which leads to the page that signs you in) until the session answers, then Saved, Bookings and the inbox.
 */
export function HeaderAccount({ language }: { language: Language }) {
  const t = translator(language);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let alive = true;
    void inboxUnreadCount(language).then((n) => alive && setSignedIn(n !== null));
    const onChange = () => setSignedIn(true);
    window.addEventListener(INBOX_EVENT, onChange);
    return () => {
      alive = false;
      window.removeEventListener(INBOX_EVENT, onChange);
    };
  }, [language]);

  if (!signedIn) {
    return (
      <Link href={`/${language}/account/bookings`} className={`${link} text-primary`}>
        {t("nav.signIn")}
      </Link>
    );
  }
  return (
    <>
      <Link href={`/${language}/account/saved`} className={`${link} text-fg`}>
        {t("nav.saved")}
      </Link>
      <Link href={`/${language}/account/bookings`} className={`${link} text-fg`}>
        {t("nav.bookings")}
      </Link>
      <InboxBell language={language} />
    </>
  );
}
