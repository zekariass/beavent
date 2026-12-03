"use server";

import { sendStepUpCode, type CodeSent } from "@/lib/business/step-up";

/** Sends the fresh one-time code a sensitive action asks for (to the signed-in person's verified phone or email). */
export async function requestStepUpCode(language: string): Promise<CodeSent> {
  return sendStepUpCode(language);
}
