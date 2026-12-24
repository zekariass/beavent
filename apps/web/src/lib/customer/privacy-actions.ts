"use server";

import type { ApiClient } from "@beavent/api-client";
import { refusedBlockers, type PrivacyBlocker, type PrivacyOverview } from "@beavent/venue";
import { customerApi, problemCode } from "@/lib/customer/session";
import {
  customerStepUpClient,
  sendCustomerStepUpCode,
  type CodeSent,
} from "@/lib/customer/step-up";

/** What a "Your data" action came to: the page as it now stands, or why not. */
export type PrivacyResult =
  | { ok: true; overview: PrivacyOverview }
  | {
      ok: false;
      problem: "signedOut" | "code" | "limit" | "blocked" | "notReady" | "failed";
      blockers?: PrivacyBlocker[];
    };

export interface Proof {
  challengeId: string;
  code: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Notices and the readable page of the download come in Amharic or English.
const noticeLanguage = (language: string) =>
  ({ language: language === "am" ? "am" : "en" }) as const;

async function overview(api: ApiClient): Promise<PrivacyResult> {
  const { data, response } = await api.GET("/v1/me/privacy");
  if (data) return { ok: true, overview: data };
  return { ok: false, problem: response.status === 401 ? "signedOut" : "failed" };
}

/** The signed-in client for the page itself (no fresh code needed). */
async function plain(language: string): Promise<ApiClient | PrivacyResult> {
  return (await customerApi(language)) ?? { ok: false, problem: "signedOut" };
}

async function stepped(language: string, proof: Proof): Promise<ApiClient | PrivacyResult> {
  if (!(await customerApi(language))) return { ok: false, problem: "signedOut" };
  return (
    (await customerStepUpClient(language, proof.challengeId, proof.code)) ?? {
      ok: false,
      problem: "code",
    }
  );
}

const isResult = (x: ApiClient | PrivacyResult): x is PrivacyResult => "ok" in x;

/** Sends the fresh code that downloading and deleting ask for. */
export async function sendDataCode(language: string): Promise<CodeSent> {
  return sendCustomerStepUpCode(language);
}

/** Asks for a copy of the person's data (built in the background). */
export async function askForExport(language: string, proof: Proof): Promise<PrivacyResult> {
  const api = await stepped(language, proof);
  if (isResult(api)) return api;
  const { response, error } = await api.POST("/v1/me/data-exports", {
    body: noticeLanguage(language),
  });
  if (!response.ok) {
    if (response.status === 401) return { ok: false, problem: "signedOut" };
    if (problemCode(error) === "RATE_LIMITED") return { ok: false, problem: "limit" };
    return { ok: false, problem: "failed" };
  }
  return overview(api);
}

/** A link to the ready file, good for a few minutes. */
export async function exportDownload(
  language: string,
  exportId: string,
  proof: Proof,
): Promise<
  { ok: true; url: string } | { ok: false; problem: "signedOut" | "code" | "notReady" | "failed" }
> {
  if (!UUID.test(exportId)) return { ok: false, problem: "notReady" };
  const api = await stepped(language, proof);
  if (isResult(api)) {
    return { ok: false, problem: !api.ok && api.problem === "code" ? "code" : "signedOut" };
  }
  const { data, response } = await api.POST("/v1/me/data-exports/{exportId}/link", {
    params: { path: { exportId } },
  });
  if (data) return { ok: true, url: data.url };
  if (response.status === 401) return { ok: false, problem: "signedOut" };
  return {
    ok: false,
    problem: response.status === 404 || response.status === 409 ? "notReady" : "failed",
  };
}

/** Asks for the account to be deleted after the grace period; refused while something is still open. */
export async function askForDeletion(language: string, proof: Proof): Promise<PrivacyResult> {
  const api = await stepped(language, proof);
  if (isResult(api)) return api;
  const { response, error } = await api.POST("/v1/me/deletion", { body: noticeLanguage(language) });
  if (!response.ok) {
    if (response.status === 401) return { ok: false, problem: "signedOut" };
    const blockers = refusedBlockers(error);
    if (blockers) return { ok: false, problem: "blocked", blockers };
    return { ok: false, problem: "failed" };
  }
  return overview(api);
}

/** "Keep my account": cancels a deletion that is still waiting. */
export async function keepAccount(language: string): Promise<PrivacyResult> {
  const api = await plain(language);
  if (isResult(api)) return api;
  const { data, response } = await api.POST("/v1/me/deletion/cancel");
  if (data) return { ok: true, overview: data };
  if (response.status === 401) return { ok: false, problem: "signedOut" };
  // Nothing left to cancel (already started, or cancelled elsewhere): show the page as it is.
  const now = await overview(api);
  return now.ok ? now : { ok: false, problem: "failed" };
}

/** Pauses the account, or resumes it. */
export async function setPaused(language: string, paused: boolean): Promise<PrivacyResult> {
  const api = await plain(language);
  if (isResult(api)) return api;
  const { data, response } = paused
    ? await api.PUT("/v1/me/pause")
    : await api.DELETE("/v1/me/pause");
  if (data) return { ok: true, overview: data };
  return { ok: false, problem: response.status === 401 ? "signedOut" : "failed" };
}

/** The page again (after "Check again"). */
export async function refreshPrivacy(language: string): Promise<PrivacyResult> {
  const api = await plain(language);
  return isResult(api) ? api : overview(api);
}
