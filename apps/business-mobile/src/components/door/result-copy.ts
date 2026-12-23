import type { DisplayPreferences } from "@beavent/calendar";

import { staffDualTime } from "../../lib/clock.ts";
import { localized, type Language, type MessageKey, type Translate } from "@beavent/i18n";

import { opensAt } from "@/door/decide";
import { enteredLine } from "@/door/entered";
import { DEFAULT_ZONE } from "@/lib/when";
import type { ScanFailure, ScanOutcome, DoorManifestOccurrence } from "@/door/types";

export type ResultTone = "success" | "info" | "warning" | "danger";

export interface ResultCopy {
  tone: ResultTone;
  icon: "success" | "check" | "warning" | "error";
  title: string;
  /** The name of the holder, when the server told us. */
  name?: string;
  /** Ticket type and serial. */
  ticket?: string;
  /** Sentences under the title, most important first. */
  lines: string[];
  /** Admitted scans clear themselves; the rest wait for a tap. */
  autoDismiss: boolean;
}

const time = (instant: string, display: DisplayPreferences) => {
  const dual = staffDualTime(instant, display);
  return `${dual.primary} (${dual.secondary})`;
};

/** What the staff member reads after a scan: words, an icon and a tone, so colour is never the only signal. */
export function outcomeCopy(
  outcome: ScanOutcome,
  ctx: {
    t: Translate;
    language: Language;
    display: DisplayPreferences;
    occurrence?: DoorManifestOccurrence;
  },
): ResultCopy {
  const { t, language, occurrence } = ctx;
  // Times on the panel are in the zone of the date's place, not the phone's (display only).
  const display: DisplayPreferences = {
    ...ctx.display,
    timeZone: occurrence?.timezone || DEFAULT_ZONE,
  };
  const lines: string[] = [];
  // When, where and by whom the ticket first came in: the server's answer, else the time this phone knows.
  const who = (o: ScanOutcome): string =>
    o.earlier
      ? enteredLine(o.earlier, t, ctx.display, occurrence?.timezone)
      : o.firstAdmittedAt
        ? enteredLine({ at: o.firstAdmittedAt }, t, ctx.display, occurrence?.timezone)
        : "";
  let tone: ResultTone;
  let icon: ResultCopy["icon"];
  let title: string;
  switch (outcome.result) {
    case "ADMITTED":
      [tone, icon, title] = [
        "success",
        "success",
        t(outcome.source === "phone" ? "door.result.admittedOffline" : "door.result.admitted"),
      ];
      break;
    case "READMITTED":
      [tone, icon, title] = ["success", "success", t("door.result.readmitted")];
      if (outcome.entryCount) lines.push(t("door.detail.entries", { count: outcome.entryCount }));
      break;
    case "EXITED":
      [tone, icon, title] = ["info", "check", t("door.result.exited")];
      if (outcome.detail === "ALREADY_OUTSIDE") lines.push(t("door.detail.alreadyOutside"));
      break;
    case "ALREADY_INSIDE":
      [tone, icon, title] = ["warning", "warning", t("door.result.already")];
      lines.push(
        outcome.detail === "REENTRY_NOT_ALLOWED"
          ? t("door.detail.noReentry")
          : who(outcome) || t("door.who.unknownTime"),
      );
      // The staff member decides at the gate: the name on the ticket is what to compare with the person in front.
      if (outcome.detail !== "REENTRY_NOT_ALLOWED") lines.push(t("door.who.check"));
      break;
    case "NOT_FOUND":
      [tone, icon, title] = ["danger", "error", t("door.result.notFound")];
      lines.push(t("door.detail.notFound"));
      break;
    case "VOID":
      [tone, icon, title] = ["danger", "error", t("door.result.void")];
      lines.push(t(`door.detail.${outcome.detail ?? "VOID"}` as MessageKey));
      break;
    case "WRONG_OCCURRENCE":
      [tone, icon, title] = ["danger", "error", t("door.result.wrongDate")];
      lines.push(
        outcome.detail === "DATE_OVER" ? t("door.detail.dateOver") : t("door.detail.wrongDate"),
      );
      break;
    case "NOT_YET_OPEN":
      [tone, icon, title] = ["danger", "error", t("door.result.notYetOpen")];
      // The server's answer carries no time; the phone's manifest may be a minute old, so only its own decision names one.
      if (occurrence && outcome.source === "phone")
        lines.push(
          t("door.detail.opensAt", {
            time: time(new Date(opensAt(occurrence)).toISOString(), display),
          }),
        );
      break;
    case "CONFLICT":
      [tone, icon, title] = ["warning", "warning", t("door.result.conflict")];
      lines.push(
        outcome.detail === "OFFLINE_DOUBLE_ADMISSION"
          ? t("door.detail.conflictDouble")
          : t("door.detail.conflictExit"),
      );
      if (outcome.detail === "OFFLINE_DOUBLE_ADMISSION") lines.push(who(outcome));
      break;
  }
  const ticket = [
    outcome.ticketType ? localized(outcome.ticketType, language) : "",
    outcome.serial ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (outcome.queued) {
    // An admission decided offline says the one thing staff must know: another phone could have let the person in too.
    lines.push(
      t(
        outcome.source === "phone" && outcome.result === "ADMITTED"
          ? "door.detail.offlineAdmit"
          : "door.detail.queued",
      ),
    );
    if (!outcome.holderName && outcome.result !== "NOT_FOUND") lines.push(t("door.detail.noName"));
  }
  return {
    tone,
    icon,
    title,
    name: outcome.holderName,
    ticket: ticket || undefined,
    lines: lines.filter(Boolean),
    autoDismiss: outcome.result === "ADMITTED" || outcome.result === "READMITTED",
  };
}

export function failureCopy(failure: ScanFailure, t: Translate): ResultCopy {
  const key: Record<ScanFailure, MessageKey> = {
    NOT_A_TICKET: "door.failure.notTicket",
    BAD_SERIAL: "door.failure.badSerial",
    NO_OFFLINE_LIST: "door.failure.noList",
    NOT_JUDGED: "door.failure.notJudged",
    NOT_PAIRED: "door.failure.notPaired",
  };
  return {
    tone: "danger",
    icon: "error",
    title: t("door.failure.title"),
    lines: [t(key[failure])],
    autoDismiss: false,
  };
}
