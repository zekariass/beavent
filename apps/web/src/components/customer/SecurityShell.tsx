import Link from "next/link";
import type { ReactNode } from "react";
import type { Language } from "@beavent/i18n";
import { Icon } from "@/components/Icon";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { SiteHeader } from "@/components/SiteHeader";
import { translator } from "@/lib/i18n";

/** The frame of an account-security page: header, a way back to the list, the title, and sign-in when nobody is. */
export function SecurityShell({
  language,
  path,
  title,
  signedIn,
  children,
}: {
  language: Language;
  path: string;
  title: string;
  signedIn: boolean;
  children: ReactNode;
}) {
  const t = translator(language);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={path} />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 pt-8 pb-12">
        <Link
          href={`/${language}/account/security`}
          className="bv-type-label inline-flex min-h-12 items-center gap-1 self-start text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="chevronLeft" size={18} />
          {t("account.security.title")}
        </Link>
        <h1 className="bv-display-m">{title}</h1>
        {signedIn ? (
          children
        ) : (
          <section className="flex flex-col items-start gap-3">
            <p className="bv-type-body max-w-prose text-fg-muted">{t("account.signedOut.body")}</p>
            <PhoneSignIn language={language} />
          </section>
        )}
      </main>
    </div>
  );
}
