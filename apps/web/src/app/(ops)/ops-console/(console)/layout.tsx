import Link from "next/link";
import type { MessageKey } from "@beavent/i18n";
import { LANGUAGE_NAMES } from "@beavent/i18n";
import { adminPath } from "@/lib/admin-path";
import { ADMIN_LANGUAGES, adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { setLanguage, signOut } from "./actions";

/**
 * `any` of the listed permissions shows the entry; no list shows it to every signed-in staff member. `superAdmin`
 * entries are for super admins for all markets only (the API refuses everyone else).
 */
const sections: { href: string; label: MessageKey; any?: string[]; superAdmin?: boolean }[] = [
  { href: "/", label: "admin.nav.overview" },
  { href: "/verification", label: "admin.nav.verification" },
  { href: "/organizations", label: "admin.nav.organizations" },
  { href: "/marketplace", label: "admin.nav.marketplace" },
  { href: "/reviews", label: "admin.nav.reviews" },
  { href: "/venues", label: "admin.nav.venues" },
  { href: "/payout-accounts", label: "admin.nav.payoutAccounts" },
  { href: "/payouts", label: "admin.nav.payouts" },
  { href: "/refunds", label: "admin.nav.refunds" },
  { href: "/receivables", label: "admin.nav.receivables" },
  { href: "/fee-policies", label: "admin.nav.feePolicies" },
  { href: "/reconciliation", label: "admin.nav.reconciliation" },
  { href: "/provider", label: "admin.nav.provider" },
  { href: "/people", label: "admin.nav.people", any: ["admin.users.manage", "admin.support"] },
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
    <div className="flex flex-1 flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col gap-1 border-b border-border p-4 md:w-60 md:border-r md:border-b-0">
        <p className="mb-4 font-semibold">{t("admin.title")}</p>
        <nav
          aria-label={t("admin.nav.label")}
          className="flex flex-row flex-wrap gap-x-2 gap-y-0 md:flex-col md:gap-1"
        >
          {visible.map((s) => (
            <Link
              key={s.href}
              href={adminPath(s.href)}
              className="rounded px-2 py-2.5 text-sm hover:bg-surface"
            >
              {t(s.label)}
            </Link>
          ))}
        </nav>
        <div className="mt-6 flex flex-col gap-2 border-t border-border pt-4 text-xs text-fg-muted md:mt-auto">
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
                  className={`min-h-12 px-1 underline ${code === language ? "font-semibold text-fg" : ""}`}
                >
                  {LANGUAGE_NAMES[code]}
                </button>
              </form>
            ))}
          </div>
          <form action={signOut}>
            <button className="min-h-12 underline">{t("admin.signOut")}</button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
