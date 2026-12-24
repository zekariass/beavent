import { adminT } from "@/lib/ops/language";
import { SignInForm } from "./SignInForm";

export async function generateMetadata() {
  const { t } = await adminT();
  return { title: t("admin.signIn.title") };
}

/** A-00: a raised panel on the midnight surface, so staff know at once this is not the business console. */
export default async function SignInPage() {
  const { t } = await adminT();
  return (
    <main className="flex flex-1 items-center justify-center bg-midnight px-4 py-16">
      <div className="flex w-full max-w-105 flex-col gap-4 rounded-xl bg-surface-raised p-8 text-fg">
        <h1 className="bv-type-title1">{t("admin.title")}</h1>
        <SignInForm />
        <p className="bv-type-caption text-fg-muted">{t("admin.signIn.note")}</p>
      </div>
    </main>
  );
}
