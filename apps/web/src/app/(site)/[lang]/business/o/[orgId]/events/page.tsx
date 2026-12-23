import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { buttonClass, listClass } from "@/components/business/ui";
import { whenText } from "./when";
import { eventKindKey } from "@/lib/event-text";

const TABS = ["UPCOMING", "DRAFTS", "PAST"] as const;
type Tab = (typeof TABS)[number];

/** The organizer's events in three tabs, soonest first (plan 6.1). */
export default async function EventsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/events">) {
  const { lang, orgId } = await params;
  const { tab: raw } = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const tab: Tab = TABS.find((x) => x === raw) ?? "UPCOMING";
  const events = unwrap(
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/events", { params: { path: { orgId }, query: { tab } } }),
  );
  const base = `/${language}/business/o/${orgId}/events`;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="bv-type-display text-balance">{t("portal.events.title")}</h1>
          <p className="bv-type-body max-w-2xl text-fg-muted">{t("portal.events.intro")}</p>
        </div>
        <Link href={`${base}/new`} className={buttonClass}>
          {t("portal.events.create")}
        </Link>
      </div>

      <nav aria-label={t("portal.events.title")} className="flex gap-2 border-b border-border">
        {TABS.map((x) => (
          <Link
            key={x}
            href={`${base}?tab=${x}`}
            aria-current={x === tab ? "page" : undefined}
            className={`bv-type-label -mb-px inline-flex min-h-11 items-center border-b-2 px-3 ${
              x === tab
                ? "border-primary text-fg"
                : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {t(`portal.events.tab.${x}`)}
          </Link>
        ))}
      </nav>

      {events.items.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t(`portal.events.empty.${tab}`)}</p>
      ) : (
        <ul className={listClass}>
          {events.items.map((e) => (
            <li key={e.id}>
              <Link
                href={`${base}/${e.id}?step=${e.status === "DRAFT" ? "details" : "review"}`}
                className="flex min-h-14 flex-col gap-1 px-3 py-3 hover:bg-surface"
              >
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="bv-type-body font-semibold">
                    {e.title || t("portal.events.untitled")}
                  </span>
                  <span className="bv-type-label text-fg-muted">
                    {t(`portal.events.status.${e.status}`)}
                  </span>
                </span>
                <span className="bv-type-caption text-fg-muted">
                  {e.nextStartsAt && e.timezone
                    ? whenText(e.nextStartsAt, e.timezone, language)
                    : t("portal.events.noDate")}
                  {" · "}
                  {t(eventKindKey(e.kind))}
                  {" · "}
                  {t(`portal.events.format.${e.format as "IN_PERSON"}`)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
