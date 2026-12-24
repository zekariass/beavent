import { redirect } from "next/navigation";
import { routeLanguage } from "@/lib/i18n";

/** The bookings of event services are listed with the quotes in the account. */
export default async function VendorBookingsPage({
  params,
}: PageProps<"/[lang]/account/vendor-bookings">) {
  const language = routeLanguage((await params).lang);
  redirect(`/${language}/account/event-services`);
}
