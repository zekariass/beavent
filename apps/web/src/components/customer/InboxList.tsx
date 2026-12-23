"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import { inboxTime, inboxWebPath, type InboxItem, type InboxPage } from "@beavent/venue";
import { INBOX_EVENT } from "@/components/customer/InboxBell";
import {
  inboxDismiss,
  inboxMarkAllRead,
  inboxMarkRead,
  inboxMore,
} from "@/lib/customer/inbox-actions";
import { translator } from "@/lib/i18n";

const button =
  "bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50";

/**
 * The inbox (plan 8.4): messages newest first with the unread ones marked by a dot and the word "Unread" (colour is
 * not the only signal). Opening an item marks it read and goes to what it is about; any item can be removed. Changes
 * apply at once and are undone with a line saying so when the server refuses.
 */
export function InboxList({ language, initial }: { language: Language; initial: InboxPage }) {
  const t = translator(language);
  const router = useRouter();
  const [items, setItems] = useState<InboxItem[]>(initial.items);
  const [cursor, setCursor] = useState<string | undefined>(initial.nextCursor);
  const [unread, setUnread] = useState(initial.unread);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();

  const publish = (n: number) => {
    setUnread(n);
    window.dispatchEvent(new CustomEvent(INBOX_EVENT, { detail: n }));
  };
  const signedOut = () => router.refresh();
  // The bell in the header learns the number the page was loaded with.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(INBOX_EVENT, { detail: initial.unread }));
  }, [initial.unread]);

  const read = (item: InboxItem) => {
    if (item.read) return;
    setItems((all) => all.map((i) => (i.id === item.id ? { ...i, read: true } : i)));
    publish(Math.max(0, unread - 1));
    start(async () => {
      const result = await inboxMarkRead(language, item.id);
      if (!result.ok && result.signedOut) signedOut();
    });
  };

  const readAll = () => {
    const before = { items, unread };
    setFailed(false);
    setItems((all) => all.map((i) => ({ ...i, read: true })));
    publish(0);
    start(async () => {
      const result = await inboxMarkAllRead(language);
      if (result.ok) return;
      if (result.signedOut) return signedOut();
      setItems(before.items);
      publish(before.unread);
      setFailed(true);
    });
  };

  const dismiss = (item: InboxItem) => {
    const before = { items, unread };
    setFailed(false);
    setItems((all) => all.filter((i) => i.id !== item.id));
    if (!item.read) publish(Math.max(0, unread - 1));
    start(async () => {
      const result = await inboxDismiss(language, item.id);
      if (result.ok) return;
      if (result.signedOut) return signedOut();
      setItems(before.items);
      publish(before.unread);
      setFailed(true);
    });
  };

  const more = () => {
    if (!cursor) return;
    setFailed(false);
    start(async () => {
      const result = await inboxMore(language, cursor);
      if (result.ok) {
        setItems((all) => [
          ...all,
          ...result.page.items.filter((n) => !all.some((i) => i.id === n.id)),
        ]);
        setCursor(result.page.nextCursor);
      } else if (result.signedOut) signedOut();
      else setFailed(true);
    });
  };

  if (items.length === 0 && !cursor) {
    return (
      <section className="flex flex-col items-start gap-2 py-6">
        <h2 className="bv-type-title2 text-fg">{t("inbox.empty.title")}</h2>
        <p className="bv-type-body max-w-prose text-fg-muted">{t("inbox.empty.body")}</p>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <p className="bv-type-caption text-fg-muted" role="status">
          {unread > 0 ? `${unread} ${t("inbox.unread").toLowerCase()}` : ""}
        </p>
        {unread > 0 ? (
          <button type="button" className={button} onClick={readAll} disabled={pending}>
            {t("inbox.markAllRead")}
          </button>
        ) : null}
      </div>
      <ul className="border-t border-border">
        {items.map((item) => {
          const href = inboxWebPath(item.target, language);
          const time = inboxTime(item.receivedAt, language);
          return (
            <li key={item.id} className="flex items-start gap-3 border-b border-border py-4">
              <span
                aria-hidden="true"
                className={`mt-2 size-2.5 shrink-0 rounded-full ${item.read ? "" : "bg-primary"}`}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h2 className={`bv-type-body text-fg ${item.read ? "" : "font-semibold"}`}>
                    {item.read ? null : <span className="sr-only">{t("inbox.unread")}: </span>}
                    {item.title}
                  </h2>
                  <p className="bv-type-caption text-fg-muted">
                    <time dateTime={item.receivedAt}>{time.primary}</time>
                    <span className="sr-only"> ({time.secondary})</span>
                  </p>
                </div>
                {item.body ? (
                  <p className="bv-type-body max-w-prose break-words text-fg-muted">{item.body}</p>
                ) : null}
                <p className="bv-type-caption text-fg-subtle" aria-hidden="true">
                  {time.secondary}
                </p>
                <div className="flex flex-wrap gap-x-5">
                  {href ? (
                    <Link href={href} className={button} onClick={() => read(item)}>
                      {t("inbox.open")}
                    </Link>
                  ) : null}
                  {item.read ? null : (
                    <button type="button" className={button} onClick={() => read(item)}>
                      {t("inbox.markRead")}
                    </button>
                  )}
                  <button
                    type="button"
                    className={button}
                    aria-label={t("inbox.dismissLabel")}
                    onClick={() => dismiss(item)}
                  >
                    {t("inbox.dismiss")}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {failed ? (
        <p role="alert" className="bv-type-label text-danger">
          {t("inbox.actionError")}
        </p>
      ) : null}
      {cursor ? (
        <button
          type="button"
          onClick={more}
          disabled={pending}
          className="bv-type-button inline-flex min-h-12 items-center self-start rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
        >
          {t("inbox.loadMore")}
        </button>
      ) : null}
    </div>
  );
}
