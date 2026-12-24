import Link from "next/link";
import { replyLabel } from "@beavent/venue/vendors-console";
import { Blocked } from "@/components/vendors-console/Blocked";
import {
  Chevron,
  Notice,
  PageHeader,
  StatusLabel,
  buttonClass,
  listClass,
  rowLinkClass,
} from "@/components/business/ui";
import { nowMs } from "@/lib/vendors-console/now";
import { portalApi } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";

/**
 * The overview of the event-services side of the business: what waits for an answer today, the bookings coming up, and
 * the way into each part. A business that has not saved its settings is told what to do first.
 */
export default async function VendorsOverviewPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/vendors">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const access = await vendorAccess(language, orgId);
  if (!access.enabled) {
    return (
      <>
        <PageHeader title={t("vendorConsole.title")} />
        <div className="max-w-160">
          <Notice tone="warning">{t("vendorConsole.profile.notEnabled")}</Notice>
        </div>
      </>
    );
  }
  if (!mayOpen(access, "quotes") && !mayOpen(access, "manage")) {
    return <Blocked language={language} title={t("vendorConsole.title")} />;
  }
  const api = await portalApi(language);
  const base = `/${language}/business/o/${orgId}/vendors`;
  const now = nowMs();
  const [leads, bookings, profile] = await Promise.all([
    access.rights.quotes
      ? api.GET("/v1/orgs/{orgId}/quote-requests", {
          params: { path: { orgId }, query: { state: "NEW", limit: 50 } },
        })
      : null,
    access.rights.quotes
      ? api.GET("/v1/orgs/{orgId}/vendor-bookings", {
          params: { path: { orgId }, query: { when: "upcoming", limit: 50 } },
        })
      : null,
    access.rights.manage
      ? api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } })
      : null,
  ]);
  const waiting = leads?.data?.counts.new ?? 0;
  const today = (leads?.data?.items ?? []).filter((lead) => replyLabel(lead, now) !== null).length;
  const upcoming = bookings?.data?.items.length ?? 0;
  const moreBookings = Boolean(bookings?.data?.page.nextCursor);
  const rows = [
    ...(access.rights.quotes
      ? [
          {
            href: `${base}/requests`,
            title: t("vendorConsole.hub.requests"),
            hint: t("vendorConsole.hub.requestsHint"),
            status:
              waiting > 0 ? (
                <StatusLabel tone={today > 0 ? "warning" : "info"}>
                  {today > 0
                    ? t("vendorsConsole.hub.replyToday", { count: today })
                    : t("vendorsConsole.hub.newRequests", { count: waiting })}
                </StatusLabel>
              ) : null,
          },
          {
            href: `${base}/bookings`,
            title: t("vendorConsole.hub.bookings"),
            hint: t("vendorConsole.hub.bookingsHint"),
            status:
              upcoming > 0 ? (
                <StatusLabel tone="neutral">
                  {moreBookings
                    ? t("vendorsConsole.hub.upcomingMore", { count: upcoming })
                    : t("vendorsConsole.hub.upcoming", { count: upcoming })}
                </StatusLabel>
              ) : null,
          },
          {
            href: `${base}/availability`,
            title: t("vendorConsole.hub.availability"),
            hint: t("vendorConsole.hub.availabilityHint"),
            status: null,
          },
        ]
      : []),
    ...(access.rights.manage
      ? [
          {
            href: `${base}/profile`,
            title: t("vendorConsole.hub.profile"),
            hint: t("vendorConsole.hub.profileHint"),
            status: null,
          },
        ]
      : []),
  ];
  const settings = profile?.data;
  return (
    <>
      <PageHeader title={t("vendorConsole.title")} subtitle={t("vendorsConsole.hub.subtitle")} />
      {settings && !settings.configured ? (
        <div className="flex max-w-160 flex-col gap-4">
          <Notice tone="info">{t("vendorConsole.profile.setup")}</Notice>
          <Link href={`${base}/profile`} className={`${buttonClass} self-start`}>
            {t("vendorsConsole.hub.setUp")}
          </Link>
        </div>
      ) : settings && settings.marketplaceStatus !== "LISTED" ? (
        <div className="max-w-160">
          <Notice tone="info">
            {t("vendorConsole.profile.notListed")}{" "}
            <Link
              href={`/${language}/business/o/${orgId}/marketplace`}
              className="font-semibold text-primary hover:underline"
            >
              {t("vendorsConsole.hub.openListing")}
            </Link>
          </Notice>
        </div>
      ) : null}
      <ul className={`${listClass} max-w-160`}>
        {rows.map((row) => (
          <li key={row.href}>
            <Link href={row.href} className={rowLinkClass}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="bv-type-body font-semibold">{row.title}</span>
                <span className="bv-type-caption text-fg-muted">{row.hint}</span>
              </span>
              {row.status}
              <Chevron />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
