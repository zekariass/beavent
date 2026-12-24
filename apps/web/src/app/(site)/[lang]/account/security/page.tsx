import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Icon } from "@/components/Icon";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const row =
  "flex min-h-16 items-center justify-between gap-4 py-3 hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus";

/** Sign-in and security: the phone number and email the person signs in with, and where they are signed in. */
export default async function SecurityPage({ params }: PageProps<"/[lang]/account/security">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const api = await customerApi(language);
  const me = api ? (await api.GET("/v1/me").catch(() => null))?.data : undefined;
  const base = `/${language}/account/security`;
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/security" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 pt-8 pb-12">
        <h1 className="bv-display-m">{t("account.security.title")}</h1>
        {!me ? (
          <section className="flex flex-col items-start gap-3">
            <h2 className="bv-type-title2 text-fg">{t("account.signedOut.title")}</h2>
            <p className="bv-type-body max-w-prose text-fg-muted">{t("account.signedOut.body")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            <li>
              <Link href={`${base}/phone`} className={row}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="bv-type-label text-fg-muted">{t("account.phone.row")}</span>
                  <span className="bv-type-body bv-numeric text-fg">
                    {me.phone ?? t("account.phone.none")}
                  </span>
                </span>
                <Icon name="chevronRight" size={18} />
              </Link>
            </li>
            <li>
              <Link href={`${base}/email`} className={row}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="bv-type-label text-fg-muted">{t("account.email.row")}</span>
                  <span className="bv-type-body text-fg [overflow-wrap:anywhere]">
                    {me.email ?? t("account.email.add")}
                  </span>
                  {me.email && !me.emailVerified ? (
                    <span className="bv-type-caption text-fg-muted">
                      {t("account.email.unverified")}
                    </span>
                  ) : null}
                </span>
                <Icon name="chevronRight" size={18} />
              </Link>
            </li>
            <li>
              <Link href={`${base}/devices`} className={row}>
                <span className="bv-type-body text-fg">{t("account.devices.row")}</span>
                <Icon name="chevronRight" size={18} />
              </Link>
            </li>
          </ul>
        )}
      </main>
    </div>
  );
}
