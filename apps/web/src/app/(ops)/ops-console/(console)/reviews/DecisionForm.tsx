"use client";

import { useAdminT } from "@/components/ops/AdminLanguage";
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
  const { t } = useAdminT();
  const choices: [string, string][] = [
    ...(reported ? ([["DISMISS", t("admin.reviews.keep")]] as [string, string][]) : []),
    ...(status === "PUBLISHED" ? ([["HIDE", t("admin.reviews.hide")]] as [string, string][]) : []),
    ...(status === "HIDDEN"
      ? ([["RESTORE", t("admin.reviews.restore")]] as [string, string][])
      : []),
  ];
  return (
    <DecisionButtons
      choices={choices}
      action={decide.bind(null, reviewId)}
      title={t("admin.reviews.decisionTitle")}
      reasonLabel={t("admin.reviews.reasonLabel")}
      quiet
    />
  );
}
