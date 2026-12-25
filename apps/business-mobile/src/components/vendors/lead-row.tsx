import type { Schemas } from "@beavent/api-client";
import { Row, StatusLabel, useApp } from "@beavent/native";
import { useRouter } from "expo-router";

import { useVendorFormat } from "@/components/vendors/format";
import { leadStatus, replyLabel } from "@/logic/vendors";

/**
 * One request in the inbox (Figma V-08): "Wedding · 150 guests", then the day (both calendars) and the place, then the
 * budget and when it was asked. The status label at the end says "Reply today" for a new request whose reply-by time is
 * near (or "Reply late" once past), and the lead's own status in the other tabs. A request not yet opened is bold.
 */
export function LeadRow({ lead, now }: { lead: Schemas["Lead"]; now: number }) {
  const { t } = useApp();
  const router = useRouter();
  const f = useVendorFormat();
  const day = f.shortDay(lead.eventOn);
  const reply = replyLabel(lead, now);
  const status = leadStatus(lead);
  const budget = lead.budget
    ? t("vendorConsole.budget", { amount: f.money(lead.budget) })
    : t("vendorConsole.noBudget");
  const asked = f.asked(f.askedAt(lead.createdAt, lead.timezone, now));
  const title = `${f.eventType(lead.eventType)} \u00B7 ${f.guests(lead.guests)}`;
  const subtitle = [
    `${day.primary} (${day.secondary}) \u00B7 ${lead.place}`,
    `${budget} \u00B7 ${asked}`,
  ].join("\n");
  return (
    <Row
      title={title}
      titleRole={lead.seen ? "body" : "bodyStrong"}
      subtitle={subtitle}
      trailing={
        reply ? (
          <StatusLabel
            tone={reply === "late" ? "danger" : "warning"}
            label={t(reply === "late" ? "vendorConsole.reply.late" : "vendorConsole.reply.today")}
          />
        ) : lead.status === "NEW" ? undefined : (
          <StatusLabel tone={status.tone} label={t(status.key)} />
        )
      }
      chevron
      accessibilityLabel={`${title}. ${day.primary}, ${day.secondary}. ${lead.place}. ${budget}. ${asked}`}
      onPress={() => router.push(`/vendors/request/${lead.id}`)}
    />
  );
}
