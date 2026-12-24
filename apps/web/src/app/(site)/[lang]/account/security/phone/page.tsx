import type { Metadata } from "next";
import { connection } from "next/server";
import { ContactChange } from "@/components/customer/ContactChange";
import { SecurityShell } from "@/components/customer/SecurityShell";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Change the phone number that signs the person in. */
export default async function ChangePhonePage({
  params,
}: PageProps<"/[lang]/account/security/phone">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const api = await customerApi(language);
  const me = api ? (await api.GET("/v1/me").catch(() => null))?.data : undefined;
  return (
    <SecurityShell
      language={language}
      path="/account/security/phone"
      title={t("account.phone.title")}
      signedIn={!!me}
    >
      {me ? <ContactChange language={language} kind="phone" current={me.phone ?? null} /> : null}
    </SecurityShell>
  );
}
