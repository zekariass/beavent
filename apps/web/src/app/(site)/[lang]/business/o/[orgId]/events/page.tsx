import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import {
  Chevron,
  PageHeader,
  StatusLabel,
  buttonClass,
  listClass,
  type StatusTone,
} from "@/components/business/ui";
import { whenText } from "./when";
import { eventKindKey } from "@/lib/event-text";

const statusTone = (status: string): StatusTone =>
  status === "PUBLISHED"
    ? "success"
    : status === "PENDING_REVIEW" || status === "SCHEDULED" || status === "SALES_PAUSED"
      ? "warning"
      : status === "CANCELLED"
        ? "danger"
        : status === "POSTPONED"
          ? "info"
          : "neutral";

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
      <PageHeader
        title={t("portal.events.title")}
        subtitle={t("portal.events.intro")}
        action={
          <Link href={`${base}/new`} className={buttonClass}>
            {t("portal.events.create")}
          </Link>
        }
      />

      <nav aria-label={t("portal.events.title")} className="flex gap-2 border-b border-border">
        {TABS.map((x) => (
          <Link
            key={x}
            href={`${base}?tab=${x}`}
            aria-current={x === tab ? "page" : undefined}
            className={`bv-type-label -mb-px inline-flex min-h-11 items-center border-b-2 px-3 ${
              x === tab
                ? "border-primary text-primary"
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
                className="flex min-h-18 items-center gap-4 px-3 py-3 hover:bg-surface"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="bv-type-body">{e.title || t("portal.events.untitled")}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {e.nextStartsAt && e.timezone
                      ? whenText(e.nextStartsAt, e.timezone, language)
                      : t("portal.events.noDate")}
                    {" · "}
                    {t(eventKindKey(e.kind))}
                    {" · "}
                    {t(`portal.events.format.${e.format as "IN_PERSON"}`)}
                  </span>
                </span>
                <StatusLabel tone={statusTone(e.status)}>
                  {t(`portal.events.status.${e.status}`)}
                </StatusLabel>
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
