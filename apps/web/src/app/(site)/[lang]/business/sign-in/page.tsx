import Link from "next/link";
import { Wordmark } from "@/components/Wordmark";
import { routeLanguage, translator } from "@/lib/i18n";
import { SignInForm } from "./SignInForm";

/** W-BC-01: one raised panel on the canvas: wordmark, title, one field, the main action, a way to create a business. */
export default async function SignInPage({ params }: PageProps<"/[lang]/business/sign-in">) {
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="flex w-full max-w-110 flex-col gap-4 rounded-xl border border-border bg-surface-raised p-8">
        <span className="self-start">
          <Wordmark href={`/${language}`} label={t("app.name")} />
        </span>
        <h1 className="bv-type-title1 text-balance">{t("portal.signIn.title")}</h1>
        <SignInForm
          language={language}
          labels={{
            destination: t("portal.signIn.destination"),
            hint: t("portal.signIn.hint"),
            sendCode: t("portal.signIn.sendCode"),
            codeSentTo: t("portal.signIn.codeSentTo"),
            submit: t("portal.signIn.submit"),
          }}
        />
        <Link
          href={`/${language}/business/onboarding`}
          className="bv-type-label-strong inline-flex min-h-10 items-center self-start text-primary hover:underline"
        >
          {t("portal.signIn.newHere")}
        </Link>
      </div>
    </main>
  );
}
