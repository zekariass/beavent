"use client";

import { useAdminT } from "@/components/ops/AdminLanguage";
import { DecisionButtons } from "@/components/ops/DecisionButtons";
import { decide } from "./actions";

export function DecisionForm({ orgId, status }: { orgId: string; status: string }) {
  const { t } = useAdminT();
  const list: [string, string] = ["LIST", t("admin.market.list")];
  const choices: Record<string, [string, string][]> = {
    PENDING_REVIEW: [list, ["REJECT", t("admin.market.sendBack")]],
    LISTED: [["DELIST", t("admin.market.takeOff")]],
    DELISTED: [["LIST", t("admin.market.listAgain")]],
    HIDDEN: [list],
  };
  return (
    <DecisionButtons
      choices={choices[status] ?? []}
      action={decide.bind(null, orgId)}
      title={t("admin.market.title")}
      reasonLabel={t("admin.market.reasonLabel")}
    />
  );
}
