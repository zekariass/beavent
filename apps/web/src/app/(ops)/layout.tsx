import type { Metadata } from "next";
import { scriptOf } from "@beavent/i18n";
import { adminLanguage } from "@/lib/ops/language";
import { fontVariables } from "@/lib/fonts";
import "@/app/globals.css";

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
      className={`${fontVariables} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
