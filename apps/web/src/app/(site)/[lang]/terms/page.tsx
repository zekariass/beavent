import { ContentPage, contentMetadata } from "@/components/ContentPage";
import { routeLanguage } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/terms">) {
  return contentMetadata("terms", (await params).lang);
}

export default async function Page({ params }: PageProps<"/[lang]/terms">) {
  return <ContentPage slug="terms" language={routeLanguage((await params).lang)} />;
}
