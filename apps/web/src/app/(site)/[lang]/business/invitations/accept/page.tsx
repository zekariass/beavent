import { redirect } from "next/navigation";
import { routeLanguage } from "@/lib/i18n";

/** Links sent before invitations had their own page pointed here: send them on, token and all. */
export default async function OldInvitationLink({
  params,
  searchParams,
}: PageProps<"/[lang]/business/invitations/accept">) {
  const language = routeLanguage((await params).lang);
  const raw = (await searchParams).token;
  const token = Array.isArray(raw) ? raw[0] : raw;
  redirect(`/${language}/invitations/accept${token ? `?token=${encodeURIComponent(token)}` : ""}`);
}
