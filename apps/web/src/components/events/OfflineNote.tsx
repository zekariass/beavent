"use client";

import type { Language } from "@beavent/i18n";
import { createTranslator } from "@beavent/i18n";
import { Notice, useOnline } from "@/components/events/ui";

/** The ticket page keeps working without a connection: the code is already on the page. Says so when the phone is offline. */
export function OfflineNote({ language }: { language: Language }) {
  const online = useOnline();
  if (online) return null;
  return (
    <Notice tone="info">
      <p>{createTranslator(language)("events.ticket.offline")}</p>
    </Notice>
  );
}
