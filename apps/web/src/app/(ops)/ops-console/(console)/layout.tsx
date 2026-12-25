import type { MessageKey } from "@beavent/i18n";
import { LANGUAGE_NAMES } from "@beavent/i18n";
import { AdminNav } from "@/components/ops/AdminNav";
import { adminPath } from "@/lib/admin-path";
import { ADMIN_LANGUAGES, adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { setLanguage, signOut } from "./actions";

/**
 * `any` of the listed permissions shows the entry; no list shows it to every signed-in staff member. `superAdmin`
 * entries are for super admins for all markets only (the API refuses everyone else). `child` entries are indented
 * under the entry above them.
 */
const sections: {
  href: string;
  label: MessageKey;
  any?: string[];
  superAdmin?: boolean;
  child?: boolean;
}[] = [
  { href: "/", label: "admin.nav.overview" },
  { href: "/verification", label: "admin.nav.verification" },
  { href: "/organizations", label: "admin.nav.organizations" },
  { href: "/marketplace", label: "admin.nav.marketplace" },
  {
    href: "/marketplace/events",
    label: "admin.events.title",
    any: ["admin.moderation"],
    child: true,
  },
  { href: "/reviews", label: "admin.nav.reviews" },
  { href: "/vendors", label: "admin.nav.vendors", any: ["admin.orgs.view"] },
  {
    href: "/vendor-bookings",
    label: "admin.nav.vendorBookings",
    any: ["admin.payments.view"],
    child: true,
  },
  { href: "/venues", label: "admin.nav.venues" },
  { href: "/payout-accounts", label: "admin.nav.payoutAccounts" },
  { href: "/payouts", label: "admin.nav.payouts" },
  { href: "/refunds", label: "admin.nav.refunds" },
  { href: "/receivables", label: "admin.nav.receivables" },
  {
    href: "/prefunds",
    label: "admin.nav.prefunds",
    any: ["admin.payments.refund"],
    child: true,
  },
  { href: "/fee-policies", label: "admin.nav.feePolicies" },
  { href: "/reconciliation", label: "admin.nav.reconciliation" },
  { href: "/provider", label: "admin.nav.provider" },
  { href: "/people", label: "admin.nav.people", any: ["admin.users.manage", "admin.support"] },
  {
    href: "/privacy",
    label: "admin.privacy.nav",
    any: ["admin.users.manage", "admin.support"],
    child: true,
  },
  { href: "/staff", label: "admin.nav.staff", superAdmin: true },
  { href: "/audit", label: "admin.nav.audit" },
  { href: "/flags", label: "admin.nav.flags" },
  { href: "/markets", label: "admin.nav.markets" },
  {
    href: "/support-settings",
    label: "admin.nav.supportSettings",
    any: ["admin.support", "admin.markets.manage"],
  },
];

export default async function ConsoleLayout({ children }: LayoutProps<"/ops-console">) {
  const me = unwrap(await (await staffApi()).GET("/v1/admin/me"));
  const { language, t } = await adminT();
  const superAdmin = me.roles.some((r) => r.roleCode === "SUPER_ADMIN" && !r.marketCode);
  const visible = sections.filter((s) =>
    s.superAdmin ? superAdmin : !s.any || s.any.some((p) => me.permissions.includes(p)),
  );
  return (
    <div className="bv-console flex flex-1 flex-col md:flex-row">
      <aside className="bv-on-midnight flex shrink-0 flex-col gap-4 bg-midnight p-3 text-on-midnight md:sticky md:top-0 md:h-screen md:w-60 md:self-start md:overflow-y-auto md:py-6">
        <p className="bv-type-title2 px-3 md:pb-2">{t("admin.title")}</p>
        <AdminNav
          label={t("admin.nav.label")}
          home={adminPath("/")}
          items={visible.map((s) => ({
            href: adminPath(s.href),
            label: t(s.label),
            child: s.child,
          }))}
        />
        <div className="bv-type-caption mt-4 flex flex-col gap-1 px-3 md:mt-auto">
          {me.roles.map((r) => (
            <p key={`${r.roleCode}-${r.marketCode ?? "all"}`}>
              {r.roleCode} · {r.marketCode ?? t("admin.allMarkets")}
            </p>
          ))}
          <div role="group" aria-label={t("admin.language")} className="flex gap-3">
            {ADMIN_LANGUAGES.map((code) => (
              <form key={code} action={setLanguage.bind(null, code)}>
                <button
                  lang={code}
                  aria-pressed={code === language}
                  className={`min-h-10 hover:underline ${code === language ? "font-semibold" : "opacity-75"}`}
                >
                  {LANGUAGE_NAMES[code]}
                </button>
              </form>
            ))}
          </div>
          <form action={signOut}>
            <button className="bv-type-label min-h-10 font-semibold hover:underline">
              {t("admin.signOut")}
            </button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-6 py-8 md:px-12 md:py-10">
        <div className="max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
