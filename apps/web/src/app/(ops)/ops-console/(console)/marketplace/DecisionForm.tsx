"use client";

import { DecisionButtons } from "@/components/ops/DecisionButtons";
import { decide } from "./actions";

const CHOICES: Record<string, [string, string][]> = {
  PENDING_REVIEW: [
    ["LIST", "List it"],
    ["REJECT", "Send back"],
  ],
  LISTED: [["DELIST", "Take it off"]],
  DELISTED: [["LIST", "List it again"]],
  HIDDEN: [["LIST", "List it"]],
};

export function DecisionForm({ orgId, status }: { orgId: string; status: string }) {
  return (
    <DecisionButtons
      choices={CHOICES[status] ?? []}
      action={decide.bind(null, orgId)}
      title="Marketplace"
      reasonLabel="Reason (audited; shown to the business when sending back or taking off)"
    />
  );
}
