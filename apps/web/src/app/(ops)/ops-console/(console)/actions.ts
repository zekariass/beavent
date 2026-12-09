"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isLanguage } from "@beavent/i18n";
import { ADMIN_LANGUAGE_COOKIE, ADMIN_LANGUAGES } from "@/lib/ops/language";
import { ACCESS_COOKIE, REFRESH_COOKIE, staffApi } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

export async function signOut(): Promise<void> {
  await (await staffApi()).POST("/v1/auth/logout", { body: { allSessions: false } });
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
  redirect(adminPath("/sign-in"));
}

/** The console's language (a cookie; the page is rendered again by the caller). */
export async function setLanguage(language: string): Promise<void> {
  if (!isLanguage(language) || !(ADMIN_LANGUAGES as readonly string[]).includes(language)) return;
  (await cookies()).set(ADMIN_LANGUAGE_COOKIE, language, {
    path: "/",
    sameSite: "strict",
    maxAge: 60 * 60 * 24 * 365,
  });
}
