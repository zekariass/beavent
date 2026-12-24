import type { Metadata } from "next";
import { connection } from "next/server";
import { ContactChange } from "@/components/customer/ContactChange";
import { SecurityShell } from "@/components/customer/SecurityShell";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Add or change the email address that signs the person in. */
export default async function ChangeEmailPage({
  params,
}: PageProps<"/[lang]/account/security/email">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const api = await customerApi(language);
  const me = api ? (await api.GET("/v1/me").catch(() => null))?.data : undefined;
  return (
    <SecurityShell
      language={language}
      path="/account/security/email"
      title={t(me?.email ? "account.email.titleChange" : "account.email.titleAdd")}
      signedIn={!!me}
    >
      {me ? <ContactChange language={language} kind="email" current={me.email ?? null} /> : null}
    </SecurityShell>
  );
}
