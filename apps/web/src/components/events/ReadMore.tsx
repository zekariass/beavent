"use client";

import { useState } from "react";
import { quietClass } from "@/components/events/ui";

/** Past this many characters a description is shown short, with "Read more". */
const LONG = 360;

/**
 * An event's description: all of it is in the page, but a long one is shown in six lines until the reader asks for
 * more (the labels are given, so the words are translated by the page). Blank lines stay paragraph breaks.
 */
export function ReadMore({ text, more, less }: { text: string; more: string; less: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG;
  return (
    <div className="flex flex-col items-start gap-1">
      <p
        className={`bv-type-body max-w-prose whitespace-pre-line text-fg ${
          long && !open ? "line-clamp-6" : ""
        }`}
      >
        {text}
      </p>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={quietClass}
        >
          {open ? less : more}
        </button>
      ) : null}
    </div>
  );
}
