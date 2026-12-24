import { localized } from "@beavent/i18n";
import { publicApi, unwrap } from "@/lib/business/session";

export interface AreaOption {
  id: string;
  label: string;
}

/** Addis Ababa's sub-cities first (the pilot city), then the other regions, named in the reader's language. */
export async function areaOptions(language: string): Promise<AreaOption[]> {
  const ref = publicApi(language);
  const regions = unwrap(
    await ref.GET("/v1/ref/admin-areas", { params: { query: { countryCode: "ET" } } }),
  );
  const addis = regions.items.find((r) => r.path === "ET.AA");
  const subCities = addis
    ? unwrap(
        await ref.GET("/v1/ref/admin-areas", {
          params: { query: { countryCode: "ET", parentId: addis.id } },
        }),
      ).items
    : [];
  const name = (a: { name: string; nameI18n?: Record<string, string> }) =>
    localized(a.nameI18n, language) || a.name;
  return [
    ...subCities.map((a) => ({ id: a.id, label: `${name(a)} — ${addis ? name(addis) : ""}` })),
    ...regions.items.filter((r) => r.path !== "ET.AA").map((r) => ({ id: r.id, label: name(r) })),
  ];
}
