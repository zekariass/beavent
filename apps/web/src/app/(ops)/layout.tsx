import type { Metadata } from "next";
import { Noto_Sans, Noto_Sans_Ethiopic } from "next/font/google";
import { scriptOf } from "@beavent/i18n";
import { adminLanguage } from "@/lib/ops/language";
import "@/app/globals.css";

// Same Latin face as the rest of the web platform (DESIGN_TOKENS.md §3.1).
const latin = Noto_Sans({ variable: "--font-latin", subsets: ["latin"] });
const ethiopic = Noto_Sans_Ethiopic({ variable: "--font-ethiopic", subsets: ["ethiopic"] });

export const metadata: Metadata = {
  title: "Beavent admin",
  description: "Internal console for Beavent platform staff",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: LayoutProps<"/ops-console">) {
  const language = await adminLanguage();
  return (
    <html
      lang={language}
      data-script={scriptOf(language)}
      className={`${latin.variable} ${ethiopic.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
