import type { Metadata } from "next";
import { scriptOf } from "@beavent/i18n";
import { AdminLanguage } from "@/components/ops/AdminLanguage";
import { adminLanguage, adminT } from "@/lib/ops/language";
import { fontVariables } from "@/lib/fonts";
import "@/app/globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await adminT();
  return {
    title: t("admin.title"),
    description: t("admin.metaDescription"),
    robots: { index: false, follow: false },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/ops-console">) {
  const language = await adminLanguage();
  return (
    <html
      lang={language}
      data-script={scriptOf(language)}
      className={`${fontVariables} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <AdminLanguage language={language}>{children}</AdminLanguage>
      </body>
    </html>
  );
}
