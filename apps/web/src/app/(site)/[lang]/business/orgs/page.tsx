import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { Chevron, listClass, secondaryButtonLargeClass } from "@/components/business/ui";

/**
 * W-BC-02: choose a business. Organizer-only businesses open on their events, event-services businesses on their
 * overview, the rest on the service menu.
 */
export default async function OrgsPage({ params }: PageProps<"/[lang]/business/orgs">) {
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const me = unwrap(await (await portalApi(language)).GET("/v1/me"));
  return (
    <main className="mx-auto flex w-full max-w-140 flex-1 flex-col gap-6 px-6 py-24">
      <h1 className="bv-type-display text-balance">{t("portal.orgs.title")}</h1>
      {me.memberships.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("portal.orgs.empty")}</p>
      ) : (
        <ul className={listClass}>
          {me.memberships.map((m) => {
            const organizerOnly =
              m.capabilities.includes("EVENTS") &&
              !m.capabilities.includes("APPOINTMENTS") &&
              !m.capabilities.includes("CLASSES");
            const vendorOnly =
              !organizerOnly &&
              m.capabilities.includes("VENDOR") &&
              !m.capabilities.includes("APPOINTMENTS") &&
              !m.capabilities.includes("CLASSES");
            const home = vendorOnly ? "vendors" : organizerOnly ? "events" : "services";
            return (
              <li key={m.orgId}>
                <Link
                  href={`/${language}/business/o/${m.orgId}/${home}`}
                  className="flex min-h-18 items-center gap-4 px-1 py-3 hover:bg-surface"
                >
                  <span
                    aria-hidden
                    className="bv-type-title2 flex size-12 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary"
                  >
                    {m.orgName.charAt(0)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="bv-type-body text-fg">{m.orgName}</span>
                    <span className="bv-type-caption text-fg-muted">{m.roleName}</span>
                  </span>
                  <Chevron />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href={`/${language}/business/onboarding`}
        className={`${secondaryButtonLargeClass} gap-2 self-start`}
      >
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-5 fill-none stroke-current stroke-[1.75]"
        >
          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
        </svg>
        {t("portal.orgs.create")}
      </Link>
    </main>
  );
}
