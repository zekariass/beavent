"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Loads the page again (a failed first load). */
export function RetryButton({ label }: { label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => start(() => router.refresh())}
      className="bv-type-button mt-2 inline-flex min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
    >
      {label}
    </button>
  );
}
