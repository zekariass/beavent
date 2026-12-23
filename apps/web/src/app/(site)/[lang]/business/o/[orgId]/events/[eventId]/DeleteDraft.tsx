"use client";

import { dangerTextButtonClass, secondaryButtonClass } from "@/components/business/ui";

/** A button in a form that asks before it submits. */
export function ConfirmButton({
  label,
  question,
  action,
  quiet = false,
}: {
  label: string;
  question?: string;
  action: () => Promise<void>;
  /** A red text action instead of an outline button, for a destructive choice beside the main one. */
  quiet?: boolean;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (question && !window.confirm(question)) e.preventDefault();
      }}
    >
      <button className={quiet ? dangerTextButtonClass : secondaryButtonClass}>{label}</button>
    </form>
  );
}
