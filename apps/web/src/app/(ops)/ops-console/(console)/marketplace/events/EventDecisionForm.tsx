"use client";

import { DecisionButtons } from "@/components/ops/DecisionButtons";
import { decideEvent } from "./actions";

/** Approve (the main action) or send back; both ask for a reason, which is kept in the audit log. */
export function EventDecisionForm({
  eventId,
  text,
}: {
  eventId: string;
  text: {
    approve: string;
    sendBack: string;
    title: string;
    reason: string;
    hint: string;
    cancel: string;
    save: string;
  };
}) {
  return (
    <DecisionButtons
      choices={[
        ["APPROVE", text.approve],
        ["REJECT", text.sendBack],
      ]}
      action={decideEvent.bind(null, eventId)}
      title={text.title}
      reasonLabel={text.reason}
      reasonHint={text.hint}
      labels={{ cancel: text.cancel, save: text.save }}
      quiet
    />
  );
}
