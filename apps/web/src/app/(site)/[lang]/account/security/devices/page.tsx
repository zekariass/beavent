import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Devices } from "@/components/customer/Devices";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { loadSessions } from "@/lib/customer/security-actions";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Where the person is signed in (devices and sessions), with a way to sign each one out. */
export default async function DevicesPage({
  params,
}: PageProps<"/[lang]/account/security/devices">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const sessions = await loadSessions(language);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/security/devices" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 pt-8 pb-12">
        <Link
          href={`/${language}/account/security`}
          className="bv-type-label inline-flex min-h-12 items-center gap-1 self-start text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="chevronLeft" size={18} />
          {t("account.security.title")}
        </Link>
        <h1 className="bv-display-m">{t("account.devices.title")}</h1>
        {!sessions.ok && sessions.signedOut ? (
          <section className="flex flex-col items-start gap-3">
            <p className="bv-type-body max-w-prose text-fg-muted">{t("account.signedOut.body")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : (
          <Devices
            language={language}
            initial={sessions.ok ? sessions.value : null}
            failed={sessions.ok ? null : sessions.message}
          />
        )}
      </main>
    </div>
  );
}
