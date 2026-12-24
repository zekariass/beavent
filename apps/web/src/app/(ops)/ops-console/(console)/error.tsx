"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAdminT } from "@/components/ops/AdminLanguage";

/**
 * Error state for console pages (SCREEN_DESIGN_STANDARDS.md §6): says what failed and offers a way on, instead of an
 * unhandled error — e.g. a staff role without the permission a page needs.
 */
export default function ConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useAdminT();
  // The console is served under a secret prefix the browser can see but client code cannot read from the server env.
  const home = `/${usePathname().split("/")[1] ?? ""}`;
  return (
    <div className="flex max-w-xl flex-col items-start gap-3">
      <h1 className="bv-type-title1">{t("admin.error.title")}</h1>
      <p className="text-fg-muted">{t("error.generic")}</p>
      {error.digest && (
        <p className="bv-type-caption text-fg-muted">
          {t("error.reference", { code: error.digest })}
        </p>
      )}
      <div className="flex gap-3">
        <button
          onClick={reset}
          className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90"
        >
          {t("admin.error.retry")}
        </button>
        <Link
          href={home}
          className="inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold hover:bg-surface"
        >
          {t("admin.error.back")}
        </Link>
      </div>
    </div>
  );
}
