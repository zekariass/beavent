"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Language } from "@beavent/i18n";
import { inboxUnreadCount } from "@/lib/customer/inbox-actions";
import { translator } from "@/lib/i18n";

/** The inbox page tells the bell when the number changes, so it stays right without a reload. */
export const INBOX_EVENT = "beavent:inbox-unread";

/**
 * Header entry to the inbox with the number of unread messages. The count is read in the browser after the page
 * loads, so the pages that use the header stay static; nothing is shown while it loads or when signed out.
 */
export function InboxBell({ language }: { language: Language }) {
  const t = translator(language);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void inboxUnreadCount(language).then((n) => alive && setCount(n));
    const onChange = (e: Event) => setCount((e as CustomEvent<number>).detail);
    window.addEventListener(INBOX_EVENT, onChange);
    return () => {
      alive = false;
      window.removeEventListener(INBOX_EVENT, onChange);
    };
  }, [language]);

  const unread = count ?? 0;
  return (
    <Link
      href={`/${language}/account/inbox`}
      aria-label={unread > 0 ? t("inbox.navUnread", { count: unread }) : t("inbox.nav")}
      className="relative inline-flex size-12 items-center justify-center rounded-full text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
    >
      <svg
        viewBox="0 0 24 24"
        width="24"
        height="24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 10a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 15 6 10Z" />
        <path d="M10 19.5a2 2 0 0 0 4 0" />
      </svg>
      {unread > 0 ? (
        <span
          aria-hidden="true"
          className="bv-type-caption absolute end-1 top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 font-semibold text-on-primary"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
