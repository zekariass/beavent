"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import { FormMessage, dangerTextButtonClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { deletePolicy, type FormState } from "./actions";

export function DeletePolicy({
  language,
  orgId,
  policyId,
}: {
  language: Language;
  orgId: string;
  policyId: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    () => deletePolicy(language, orgId, policyId),
    {} as FormState,
  );
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <FormMessage error={state.error} />
      <button disabled={pending} className={dangerTextButtonClass}>
        {t("catalogue.policies.delete")}
      </button>
    </form>
  );
}
