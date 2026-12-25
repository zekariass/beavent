"use client";

import { useRouter } from "next/navigation";
import { inputBaseClass } from "@/components/business/ui";

/**
 * The events of the business as a select: choosing one opens the same page for that event (each option carries its own
 * address, so the filter is plain navigation and the address can be shared).
 */
export function EventFilter({
  label,
  options,
  value,
}: {
  label: string;
  options: readonly { id: string; label: string; href: string }[];
  value: string;
}) {
  const router = useRouter();
  return (
    <label className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
      <span className="bv-type-label shrink-0">{label}</span>
      <select
        value={value}
        onChange={(e) => {
          const next = options.find((o) => o.id === e.target.value);
          if (next) router.push(next.href);
        }}
        className={`${inputBaseClass} w-full sm:w-80`}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
