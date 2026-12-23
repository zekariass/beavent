import type { Metadata } from "next";
import { scriptOf } from "@beavent/i18n";
import { routeLanguage, SITE_LANGUAGES, translator } from "@/lib/i18n";
import { SiteFooter } from "@/components/SiteFooter";
import { fontVariables } from "@/lib/fonts";
import "@/app/globals.css";

export function generateStaticParams() {
  return SITE_LANGUAGES.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  return {
    title: t("app.name"),
    description: t("app.tagline"),
    alternates: { languages: Object.fromEntries(SITE_LANGUAGES.map((l) => [l, `/${l}`])) },
  };
}

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const language = routeLanguage((await params).lang);
  return (
    <html
      lang={language}
      data-script={scriptOf(language)}
      className={`${fontVariables} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
