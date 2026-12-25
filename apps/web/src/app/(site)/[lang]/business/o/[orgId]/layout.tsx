import Link from "next/link";
import { BusinessBell } from "@/components/business/BusinessBell";
import {
  ConsoleMain,
  LanguageLinks,
  WorkspaceNav,
  type NavGroup,
} from "@/components/business/WorkspaceNav";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { signOut } from "../../actions";

/**
 * Console shell (Figma W-BC): a 240 px sidebar with the business switcher on top, links grouped by what the business
 * does (its capabilities), language and sign-out at the bottom; the main column is to its right. Below 1024 px the
 * sidebar becomes a top bar whose groups scroll in one row.
 */
export default async function WorkspaceLayout({
  children,
  params,
}: LayoutProps<"/[lang]/business/o/[orgId]">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const org = unwrap(
    await (await portalApi(language)).GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }),
  );
  // Customers' requests for money back: the link is for those who may answer them, with how many wait.
  const waiting = (
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/refund-requests/waiting", {
      params: { path: { orgId } },
    })
  ).data;
  const base = `/${language}/business/o/${orgId}`;
  const link = (path: string, text: string) => [`${base}/${path}`, text] as const;

  // What the business does decides the groups. An organization without capability data yet shows everything.
  const caps = new Set<string>(org.capabilities);
  const unknown = caps.size === 0;
  const bookable = unknown || caps.has("APPOINTMENTS") || caps.has("CLASSES");
  const hasEvents = unknown || caps.has("EVENTS");
  // No appointments: an organizer (events) or an event-services business; neither has a calendar, menu or till.
  const organizerOnly = !bookable;
  // Event services (docs/11): its own group, for a business that offers them; the new requests are counted in the link.
  const hasVendor = caps.has("VENDOR");
  const newRequests = hasVendor
    ? (
        await (
          await portalApi(language)
        ).GET("/v1/orgs/{orgId}/quote-requests", {
          params: { path: { orgId }, query: { state: "NEW", limit: 1 } },
        })
      ).data?.counts.new
    : undefined;
  const vendorGroup: NavGroup[] = hasVendor
    ? [
        {
          heading: t("vendorConsole.title"),
          links: [
            [`${base}/vendors`, t("vendorsConsole.nav.overview"), true],
            link(
              "vendors/requests",
              newRequests
                ? `${t("vendorConsole.requests.title")} (${newRequests})`
                : t("vendorConsole.requests.title"),
            ),
            link("vendors/bookings", t("vendorConsole.bookings.title")),
            link("vendors/availability", t("vendorConsole.availability.title")),
            link("vendors/profile", t("vendorConsole.profile.title")),
          ],
        },
      ]
    : [];

  const money = {
    heading: t("portal.nav.group.money"),
    links: [
      link("earnings", t("portal.nav.earnings")),
      link("finance", t("portal.nav.finance")),
      link("verification", t("portal.nav.verification")),
      link("get-paid", t("portal.nav.getPaid")),
    ],
  };
  const groups: NavGroup[] = organizerOnly
    ? [
        ...(hasEvents
          ? [
              {
                heading: t("portal.nav.group.events"),
                links: [link("events", t("portal.nav.events")), link("door", t("doorStaff.title"))],
              },
            ]
          : []),
        ...vendorGroup,
        money,
        {
          heading: t("portal.nav.group.found"),
          links: [
            link("marketplace", t("portal.nav.marketplace")),
            link("reviews", t("portal.nav.reviews")),
            link("marketing", t("portal.nav.marketing")),
            ...(hasEvents ? [link("embed", t("portal.nav.ticketWidget"))] : []),
          ],
        },
        {
          heading: t("portal.nav.group.business"),
          links: [
            link("team", t("portal.nav.teamRoles")),
            link("settings", t("portal.nav.settings")),
          ],
        },
      ]
    : [
        {
          heading: t("portal.nav.group.bookings"),
          links: [
            link("calendar", t("portal.nav.calendar")),
            link("clients", t("portal.nav.clients")),
            link("forms", t("portal.nav.forms")),
            link("services", t("portal.nav.menu")),
            link("team", t("portal.nav.team")),
            link("rota", t("portal.nav.rota")),
            link("policies", t("portal.nav.policies")),
          ],
        },
        {
          heading: t("portal.nav.group.sales"),
          links: [
            link("sell", t("portal.nav.sell")),
            link("products", t("portal.nav.products")),
            ...(waiting
              ? [
                  link(
                    "refund-requests",
                    waiting.count > 0
                      ? `${t("portal.nav.refundRequests")} (${waiting.count})`
                      : t("portal.nav.refundRequests"),
                  ),
                ]
              : []),
            link("cash", t("portal.nav.cash")),
            link("gift-cards", t("portal.nav.giftCards")),
          ],
        },
        money,
        {
          heading: t("portal.nav.group.found"),
          links: [
            link("marketplace", t("portal.nav.marketplace")),
            link("reviews", t("portal.nav.reviews")),
            link("marketing", t("portal.nav.marketing")),
            link("share", t("portal.nav.share")),
            link("embed", t("portal.nav.embed")),
          ],
        },
        ...(hasEvents
          ? [
              {
                heading: t("portal.nav.group.events"),
                links: [link("events", t("portal.nav.events")), link("door", t("doorStaff.title"))],
              },
            ]
          : []),
        ...vendorGroup,
        {
          heading: t("portal.nav.group.business"),
          links: [link("settings", t("portal.nav.settings"))],
        },
      ];

  return (
    <div className="bv-console flex flex-1 flex-col lg:flex-row">
      <aside className="flex shrink-0 flex-col gap-3 border-b border-border bg-surface px-4 py-3 lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:gap-6 lg:self-start lg:overflow-y-auto lg:border-e lg:border-b-0 lg:py-6 print:hidden">
        <div className="flex items-start gap-1">
          <Link
            href={`/${language}/business/orgs`}
            className="group flex min-w-0 flex-1 items-start justify-between gap-2 rounded-lg px-3 py-1 hover:bg-surface-pressed"
          >
            <span className="flex min-w-0 flex-col">
              <span className="bv-type-title2 text-fg">{org.displayName}</span>
              <span className="bv-type-caption text-fg-muted">{t("portal.nav.switch")}</span>
            </span>
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="mt-1 size-5 shrink-0 fill-none stroke-fg-muted stroke-[1.75]"
            >
              <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <BusinessBell language={language} orgId={orgId} />
        </div>
        <WorkspaceNav groups={groups} label={org.displayName} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 lg:mt-auto lg:flex-col lg:items-start">
          <LanguageLinks current={language} label={t("language.label")} />
          <form action={signOut.bind(null, language)}>
            <button className="bv-type-label inline-flex min-h-10 items-center font-semibold text-danger hover:underline">
              {t("portal.signOut")}
            </button>
          </form>
        </div>
      </aside>
      <ConsoleMain>{children}</ConsoleMain>
    </div>
  );
}
