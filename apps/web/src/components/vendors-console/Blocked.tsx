import { PageHeader, Notice } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import type { Language } from "@beavent/i18n";

/** A page the person may not open: the business does not offer event services, or their role does not include it. */
export function Blocked({ language, title }: { language: Language; title: string }) {
  const t = translator(language);
  return (
    <>
      <PageHeader title={title} />
      <div className="max-w-160">
        <Notice tone="warning">
          <p className="bv-type-body font-semibold">{t("vendorConsole.denied.title")}</p>
          <p className="bv-type-body mt-1">{t("vendorConsole.denied.body")}</p>
        </Notice>
      </div>
    </>
  );
}
