import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { SiteHeader } from "@/components/SiteHeader";
import { ListFailed } from "@/components/vendors/ListFailed";
import { VendorPaymentStatus } from "@/components/vendors/VendorPaymentStatus";
import { routeLanguage, translator } from "@/lib/i18n";
import { readBooking, withCustomer } from "@/lib/vendors/data";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Where the payment provider sends the person back to after the deposit of an event-service booking, and where an
 * unpaid one is paid from. `?result=` is what the provider's redirect said; it is never proof: the page asks Beavent,
 * which asks the provider.
 */
export default async function VendorPaymentPage({
  params,
  searchParams,
}: PageProps<"/[lang]/account/vendor-bookings/[bookingId]/payment">) {
  await connection();
  const { lang, bookingId } = await params;
  const { result } = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const read = await withCustomer(language, (api) => readBooking(api, bookingId));
  if (read.signedIn && "error" in read && read.error === 404) notFound();
  const outcome =
    result === "success" || result === "cancel" || result === "error" ? result : "pending";
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/account/vendor-bookings/${bookingId}/payment`} />
      <main className="bv-column flex max-w-4xl flex-1 flex-col gap-6 py-8">
        {!read.signedIn ? (
          <section className="mx-auto flex w-full max-w-md flex-col gap-5 py-8">
            <h1 className="bv-display-m">{t("vendorsWeb.signedOut.title")}</h1>
            <p className="bv-type-body text-lg text-fg-muted">
              {t("eventServices.booking.signedOut")}
            </p>
            <PhoneSignIn language={language} />
          </section>
        ) : "error" in read ? (
          <ListFailed language={language} message={t("eventServices.booking.error")} />
        ) : (
          <VendorPaymentStatus language={language} outcome={outcome} initial={read.value} />
        )}
      </main>
    </div>
  );
}
