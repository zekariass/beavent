import { ContentPage, contentMetadata } from "@/components/ContentPage";
import { routeLanguage } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/help">) {
  return contentMetadata("help", (await params).lang);
}

export default async function Page({ params }: PageProps<"/[lang]/help">) {
  return <ContentPage slug="help" language={routeLanguage((await params).lang)} />;
}
