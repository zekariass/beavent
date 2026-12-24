// "Your data" (B6): what the screen does after each request. The parts of the page themselves come from
// `exportPanel`/`deletionPanel` in @beavent/venue, shared with the website.
import { refusedBlockers, type PrivacyBlocker } from "@beavent/venue";

export type Outcome =
  | { kind: "done" }
  /** A fresh code first: open the code sheet, then send the same request again. */
  | { kind: "stepUp" }
  /** The deletion was refused: show what is still open. */
  | { kind: "blocked"; blockers: PrivacyBlocker[] }
  /** Too many downloads for now: load the page again, it says from when. */
  | { kind: "limit" }
  /** The file is not there (any more): load the page again. */
  | { kind: "stale" }
  | { kind: "signedOut" }
  | { kind: "failed" };

/** What a request's answer means for the screen (`status` and the problem body the API sent). */
export function outcomeOf(status: number, problem?: unknown): Outcome {
  if (status >= 200 && status < 300) return { kind: "done" };
  const code =
    typeof problem === "object" && problem !== null
      ? (problem as { code?: unknown }).code
      : undefined;
  if (status === 401) return { kind: "signedOut" };
  if (status === 403 && code === "STEP_UP_REQUIRED") return { kind: "stepUp" };
  if (status === 429 || code === "RATE_LIMITED") return { kind: "limit" };
  if (status === 409) {
    const blockers = refusedBlockers(problem);
    if (blockers) return { kind: "blocked", blockers };
  }
  if (status === 404 || status === 409) return { kind: "stale" };
  return { kind: "failed" };
}

/** Notices and the download's readable page come in Amharic or English. */
export const noticeLanguage = (language: string): { language: "am" | "en" } => ({
  language: language === "am" ? "am" : "en",
});
