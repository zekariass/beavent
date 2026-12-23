import { ContentPage, contentMetadata } from "@/components/ContentPage";
import { routeLanguage } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/about">) {
  return contentMetadata("about", (await params).lang);
}

export default async function Page({ params }: PageProps<"/[lang]/about">) {
  return <ContentPage slug="about" language={routeLanguage((await params).lang)} />;
}
