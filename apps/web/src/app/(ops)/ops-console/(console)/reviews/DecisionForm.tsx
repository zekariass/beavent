"use client";

import { DecisionButtons } from "@/components/ops/DecisionButtons";
import { decide } from "./actions";

export function DecisionForm({
  reviewId,
  status,
  reported,
}: {
  reviewId: string;
  status: string;
  reported: boolean;
}) {
  const choices: [string, string][] = [
    ...(reported ? ([["DISMISS", "Keep it"]] as [string, string][]) : []),
    ...(status === "PUBLISHED" ? ([["HIDE", "Hide it"]] as [string, string][]) : []),
    ...(status === "HIDDEN" ? ([["RESTORE", "Put it back"]] as [string, string][]) : []),
  ];
  return (
    <DecisionButtons
      choices={choices}
      action={decide.bind(null, reviewId)}
      title="Review"
      reasonLabel="Reason (recorded with the decision)"
    />
  );
}
