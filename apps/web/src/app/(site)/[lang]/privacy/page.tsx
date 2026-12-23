import { ContentPage, contentMetadata } from "@/components/ContentPage";
import { routeLanguage } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/privacy">) {
  return contentMetadata("privacy", (await params).lang);
}

export default async function Page({ params }: PageProps<"/[lang]/privacy">) {
  return <ContentPage slug="privacy" language={routeLanguage((await params).lang)} />;
}
