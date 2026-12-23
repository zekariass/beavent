import { ContentPage, contentMetadata } from "@/components/ContentPage";
import { routeLanguage } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/partner-help">) {
  return contentMetadata("partnerHelp", (await params).lang);
}

export default async function Page({ params }: PageProps<"/[lang]/partner-help">) {
  return <ContentPage slug="partnerHelp" language={routeLanguage((await params).lang)} />;
}
