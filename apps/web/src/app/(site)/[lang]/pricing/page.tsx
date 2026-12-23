import { ContentPage, contentMetadata } from "@/components/ContentPage";
import { routeLanguage } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/pricing">) {
  return contentMetadata("pricing", (await params).lang);
}

export default async function Page({ params }: PageProps<"/[lang]/pricing">) {
  return <ContentPage slug="pricing" language={routeLanguage((await params).lang)} />;
}
