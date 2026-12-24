"use client";

import { useActionState, useState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { CheckBox } from "@/components/business/ui";
import { changeCapabilities, type CapabilityState } from "./actions";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const button =
  "self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50";

/** What the organization does on Beavent: the three main parts first, the rest below. */
export function CapabilityEditor({
  orgId,
  current,
  codes,
}: {
  orgId: string;
  current: string[];
  codes: string[];
}) {
  const { t } = useAdminT();
  const [on, setOn] = useState<string[]>(current);
  const [state, action, pending] = useActionState(
    changeCapabilities.bind(null, orgId),
    {} as CapabilityState,
  );
  const label = (code: string) => {
    const key = `admin.capability.${code}` as Parameters<typeof t>[0];
    const said = t(key);
    return said === key ? code : said;
  };
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-4">
      <fieldset className="flex flex-col gap-1">
        <legend className="bv-type-label mb-2">{t("admin.org.cap.legend")}</legend>
        <div className="divide-y divide-border border-y border-border">
          {codes.map((code) => (
            <label
              key={code}
              className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2"
            >
              <span>{label(code)}</span>
              <CheckBox
                name="capability"
                value={code}
                checked={on.includes(code)}
                onChange={(checked) =>
                  setOn((now) => (checked ? [...now, code] : now.filter((c) => c !== code)))
                }
              />
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1">
        {t("admin.recv.why")}
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-success">{state.done}</p>}
      <button disabled={pending || on.length === 0} className={button}>
        {t("admin.recv.save")}
      </button>
    </form>
  );
}
