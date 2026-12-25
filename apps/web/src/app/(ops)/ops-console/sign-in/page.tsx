import { adminT } from "@/lib/ops/language";
import { SignInForm } from "./SignInForm";

export async function generateMetadata() {
  const { t } = await adminT();
  return { title: t("admin.signIn.title") };
}

/**
 * A-00: the console's own colours (the page background and a raised panel), with the midnight band of the console's
 * sidebar over the title, so staff know at once this is not the business console. The same tokens in light and dark.
 */
export default async function SignInPage() {
  const { t } = await adminT();
  return (
    <main className="flex flex-1 items-center justify-center bg-background px-4 py-16">
      <div className="w-full max-w-105 overflow-hidden rounded-xl border border-border bg-surface-raised text-fg">
        <div className="bv-on-midnight bg-midnight px-8 py-5 text-on-midnight">
          <h1 className="bv-type-title1">{t("admin.title")}</h1>
        </div>
        <div className="flex flex-col gap-4 p-8">
          <SignInForm />
          <p className="bv-type-caption text-fg-muted">{t("admin.signIn.note")}</p>
        </div>
      </div>
    </main>
  );
}
