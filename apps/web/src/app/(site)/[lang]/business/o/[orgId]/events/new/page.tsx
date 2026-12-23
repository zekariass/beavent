import { localized } from "@beavent/i18n";
import { routeLanguage, translator } from "@/lib/i18n";
import { publicApi, unwrap } from "@/lib/business/session";
import { PageHeader } from "@/components/business/ui";
import { NewEventForm } from "./NewEventForm";

/** A new event: its title, category and whether it is one date or several days. */
export default async function NewEventPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/events/new">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const categories = unwrap(
    await publicApi(language).GET("/v1/ref/categories", { params: { query: { kind: "EVENT" } } }),
  );
  return (
    <>
      <PageHeader title={t("portal.events.new.title")} subtitle={t("portal.events.new.intro")} />
      <NewEventForm
        language={language}
        orgId={orgId}
        categories={categories.items.map((c) => ({ id: c.id, label: localized(c.name, language) }))}
      />
    </>
  );
}
