import type { Metadata } from "next";
import { connection } from "next/server";
import { TransferOffer } from "@/components/events/TransferOffer";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage } from "@/lib/i18n";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  // The address may carry an offer's code after `#`; never send it on to another site.
  referrer: "no-referrer",
};

/**
 * A ticket offered to the person (E-13, recipient side). Opened from the message with the link's code after `#`; the
 * page signs the person in on the spot when needed and then shows the event, the sender and the two answers.
 */
export default async function TransferPage({
  params,
}: PageProps<"/[lang]/tickets/transfer/[transferId]">) {
  await connection();
  const { lang, transferId } = await params;
  const language = routeLanguage(lang);
  const signedIn = (await customerApi(language)) !== null;
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/tickets/transfer/${transferId}`} />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {/* Signing in changes what the offer shows: start it afresh then. */}
        <TransferOffer
          key={signedIn ? "in" : "out"}
          language={language}
          transferId={transferId}
          signedIn={signedIn}
        />
      </main>
    </div>
  );
}
