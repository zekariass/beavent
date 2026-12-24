import { redirect } from "next/navigation";
import { routeLanguage } from "@/lib/i18n";

/** The list of quote requests is part of Event services in the account. */
export default async function QuoteRequestsPage({
  params,
}: PageProps<"/[lang]/account/quote-requests">) {
  const language = routeLanguage((await params).lang);
  redirect(`/${language}/account/event-services`);
}
