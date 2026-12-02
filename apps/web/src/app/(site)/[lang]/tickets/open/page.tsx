import type { Metadata } from "next";
import { OpenTicketLink } from "@/components/events/OpenTicketLink";
import { SiteHeader } from "@/components/SiteHeader";
import { routeLanguage } from "@/lib/i18n";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The link texted to a guest: it opens the tickets of the order and leaves no key in the address. */
export default async function OpenTicketsPage({ params }: PageProps<"/[lang]/tickets/open">) {
  const language = routeLanguage((await params).lang);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/tickets/open" />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        <OpenTicketLink language={language} />
      </main>
    </div>
  );
}
