"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Language } from "@beavent/i18n";
import { businessUnreadCount } from "@/lib/business/inbox-actions";
import { translator } from "@/lib/i18n";

/** The inbox page tells the bell when the number changes, so it stays right without a reload. */
export const BUSINESS_INBOX_EVENT = "beavent:business-inbox-unread";

/** How often the number is read again while the console is open (the console does not stream messages). */
const POLL_MS = 60_000;

/**
 * Entry to the business inbox in the console's top-left corner, with the number of unread messages. The count is read
 * in the browser after the page loads and again every minute and whenever the inbox page changes it; nothing is shown
 * while it loads or when it cannot be read.
 */
export function BusinessBell({ language, orgId }: { language: Language; orgId: string }) {
  const t = translator(language);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const read = () =>
      void businessUnreadCount(language).then((n) => alive && n !== null && setCount(n));
    read();
    const timer = setInterval(read, POLL_MS);
    const onChange = (e: Event) => setCount((e as CustomEvent<number>).detail);
    window.addEventListener(BUSINESS_INBOX_EVENT, onChange);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(BUSINESS_INBOX_EVENT, onChange);
    };
  }, [language]);

  const unread = count ?? 0;
  return (
    <Link
      href={`/${language}/business/o/${orgId}/inbox`}
      aria-label={unread > 0 ? t("inbox.navUnread", { count: unread }) : t("inbox.nav")}
      className="relative inline-flex size-12 shrink-0 items-center justify-center rounded-full text-fg hover:bg-surface-pressed focus-visible:outline-2 focus-visible:outline-focus"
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
