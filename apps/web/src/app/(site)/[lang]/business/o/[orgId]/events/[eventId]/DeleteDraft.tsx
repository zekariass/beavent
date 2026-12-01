"use client";

import { secondaryButtonClass } from "@/components/business/ui";

/** A button in a form that asks before it submits. */
export function ConfirmButton({
  label,
  question,
  action,
}: {
  label: string;
  question?: string;
  action: () => Promise<void>;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (question && !window.confirm(question)) e.preventDefault();
      }}
    >
      <button className={secondaryButtonClass}>{label}</button>
    </form>
  );
}
