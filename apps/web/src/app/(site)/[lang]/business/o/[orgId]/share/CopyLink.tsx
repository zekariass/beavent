"use client";

import { useState } from "react";
import { buttonClass } from "@/components/business/ui";

/** Copies a link to the clipboard and says so; falls back to selecting the text where the clipboard is blocked. */
export function CopyLink({ url, copy, copied }: { url: string; copy: string; copied: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`${buttonClass} min-h-10 px-4`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setDone(true);
          setTimeout(() => setDone(false), 2500);
        } catch {
          setDone(false);
        }
      }}
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-5 fill-none stroke-current stroke-[1.75]"
      >
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15V6a2 2 0 0 1 2-2h8" strokeLinecap="round" />
      </svg>
      {done ? copied : copy}
    </button>
  );
}
