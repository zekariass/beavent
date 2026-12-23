import Link from "next/link";

/** The "beavent" wordmark: the brand gradient on the letters and a champagne sparkle (the logo is a placeholder). */
export function Wordmark({
  href,
  label,
  size = "md",
}: {
  href: string;
  label: string;
  size?: "md" | "sm";
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="inline-flex min-h-12 items-start gap-px rounded-md pt-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <span
        aria-hidden="true"
        className={`bg-brand-gradient bg-clip-text font-semibold leading-none tracking-tight text-transparent ${
          size === "md" ? "text-3xl" : "text-[1.75rem]"
        }`}
        style={{ fontFamily: "var(--font-display, inherit)" }}
      >
        beavent
      </span>
      <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true" className="text-accent">
        <path d="M5 0 6 4 10 5 6 6 5 10 4 6 0 5 4 4Z" fill="currentColor" />
      </svg>
    </Link>
  );
}
