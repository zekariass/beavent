// "Your data" (B6, docs/security/data-protection.md): what the download, pause and delete parts of the page show for
// the API's `PrivacyOverview`. Pure functions shared by the website and the consumer app, so both say the same thing.
import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { Language, MessageKey, Translate } from "@beavent/i18n";

export type PrivacyOverview = Schemas["PrivacyOverview"];
export type DataExport = Schemas["DataExport"];
export type AccountDeletion = Schemas["AccountDeletion"];
export type PrivacyBlocker = Schemas["PrivacyBlocker"];

/** The download part: the latest file and whether a new one can be asked for. */
export type ExportPanel =
  | { kind: "none"; canAsk: boolean; askFrom?: string }
  | { kind: "queued"; exportId: string }
  | { kind: "ready"; exportId: string; until?: string; canAsk: boolean; askFrom?: string }
  | { kind: "failed"; exportId: string; canAsk: boolean; askFrom?: string }
  | { kind: "expired"; canAsk: boolean; askFrom?: string };

export function exportPanel(overview: PrivacyOverview): ExportPanel {
  const latest = overview.exports[0];
  const canAsk = overview.exportsLeft > 0;
  const askFrom = canAsk ? undefined : overview.nextExportAt;
  if (!latest) return { kind: "none", canAsk, askFrom };
  switch (latest.status) {
    case "QUEUED":
    case "BUILDING":
      return { kind: "queued", exportId: latest.id };
    case "READY":
      return { kind: "ready", exportId: latest.id, until: latest.expiresAt, canAsk, askFrom };
    case "FAILED":
      return { kind: "failed", exportId: latest.id, canAsk, askFrom };
    case "EXPIRED":
      return { kind: "expired", canAsk, askFrom };
    default:
      // A status this version does not know: offer nothing it cannot explain.
      return { kind: "none", canAsk, askFrom };
  }
}

/** The delete part: can it be asked for, what stops it, or where a deletion asked for stands. */
export type DeletionPanel =
  | { kind: "available"; graceDays: number }
  | { kind: "blocked"; blockers: PrivacyBlocker[] }
  | { kind: "scheduled"; on?: string }
  | { kind: "postponed"; on?: string; blockers: PrivacyBlocker[] }
  | { kind: "inProgress" };

export function deletionPanel(overview: PrivacyOverview): DeletionPanel {
  const deletion = overview.deletion;
  if (!deletion) {
    return overview.blockers.length > 0
      ? { kind: "blocked", blockers: overview.blockers }
      : { kind: "available", graceDays: overview.gracePeriodDays };
  }
  switch (deletion.status) {
    case "SCHEDULED":
      return { kind: "scheduled", on: deletion.scheduledFor };
    case "POSTPONED":
      return {
        kind: "postponed",
        on: deletion.scheduledFor,
        blockers: deletion.blockers?.length ? deletion.blockers : overview.blockers,
      };
    default:
      // IN_PROGRESS, or a status added later: the deletion is under way and can no longer be cancelled.
      return { kind: "inProgress" };
  }
}

/** Whether "Keep my account" is offered: only while the deletion waits. */
export const canKeepAccount = (panel: DeletionPanel): boolean =>
  panel.kind === "scheduled" || panel.kind === "postponed";

const BLOCKER_KINDS = [
  "UPCOMING_BOOKING",
  "UPCOMING_TICKET",
  "UNSETTLED_REFUND",
  "OPEN_VENDOR_BOOKING",
  "GIFT_CARD_BALANCE",
  "ACCOUNT_CREDIT",
  "SOLE_OWNER",
  "STAFF_ROLE",
] as const;

/** One sentence per thing that stops a deletion, in the reader's language; a kind added later gets the general one. */
export function blockerLines(blockers: readonly PrivacyBlocker[], t: Translate): string[] {
  return blockers.map((b) => {
    const known = (BLOCKER_KINDS as readonly string[]).includes(b.kind);
    const key = (known ? `yourData.blocker.${b.kind}` : "yourData.blocker.other") as MessageKey;
    return t(key, { count: b.count, names: (b.names ?? []).join(", ") });
  });
}

/** The things a refused deletion named (`409` with reason `OPEN_OBLIGATIONS`), or null for any other answer. */
export function refusedBlockers(problem: unknown): PrivacyBlocker[] | null {
  if (typeof problem !== "object" || problem === null) return null;
  const p = problem as { reason?: unknown; blockers?: unknown };
  if (p.reason !== "OPEN_OBLIGATIONS" || !Array.isArray(p.blockers)) return null;
  return p.blockers.filter(
    (b): b is PrivacyBlocker =>
      typeof b === "object" && b !== null && typeof (b as PrivacyBlocker).kind === "string",
  );
}

/** A day in both calendars, the reader's first (DD7), for "ready until", "deleted on" and "ask again from". */
export function privacyDate(
  iso: string,
  language: Language,
): { primary: string; secondary: string } {
  const prefs = defaultDisplayPreferences(language === "am" || language === "om" ? language : "en");
  return formatDualDate(iso, prefs, { year: true });
}
