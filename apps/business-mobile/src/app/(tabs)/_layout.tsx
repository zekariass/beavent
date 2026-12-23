import { BeaventTabs, type TabSpec } from "@beavent/native";
import { usePathname, useRouter } from "expo-router";
import { useEffect } from "react";

import { useVisibleTabs } from "@/access/provider";
import { homeTab, type TabName } from "@/logic/access";

/**
 * Business app tabs (DD13, MARKETPLACE_NAVIGATION.md §6): Today (B-1), Calendar (B-2), Check-in (B-3), Sales (selling
 * goods, the cash drawer; plan 4.6), More (B-5). The tabs are filtered by what the person may use (`visibleTabs`): door
 * staff with only an event assignment see Check-in and More; Calendar needs the appointments capability and a calendar
 * permission; Sales the till's permissions. Signed out, while the rights load, and when they could not be loaded, every
 * tab shows (each asks to sign in or says what failed); the server refuses what the person may not do anyway.
 */
const TABS: readonly (TabSpec & { name: TabName })[] = [
  { name: "index", icon: "clock", label: "nav.today", href: "/", sf: "clock", md: "schedule" },
  {
    name: "calendar",
    icon: "calendarDays",
    label: "nav.calendar",
    href: "/calendar",
    sf: "calendar",
    md: "calendar_month",
  },
  {
    name: "checkin",
    icon: "qr",
    label: "door.tab",
    href: "/checkin",
    sf: "qrcode.viewfinder",
    md: "qr_code_scanner",
  },
  {
    name: "sales",
    icon: "card",
    label: "nav.sales",
    href: "/sales",
    sf: "creditcard",
    md: "point_of_sale",
  },
  {
    name: "more",
    icon: "more",
    label: "nav.more",
    href: "/more",
    sf: "ellipsis.circle",
    md: "more_horiz",
  },
];

export default function TabsLayout() {
  const { tabs: shown, known } = useVisibleTabs();
  const home = homeTab(shown);
  const pathname = usePathname();
  const router = useRouter();
  // The first screen is Today; a person who does not see it starts where they work.
  useEffect(() => {
    if (known && home !== "index" && pathname === "/")
      router.replace(TABS.find((tab) => tab.name === home)!.href as never);
  }, [known, home, pathname, router]);
  return (
    <BeaventTabs
      tabs={TABS.map((tab) => ({ ...tab, hidden: !shown.includes(tab.name) }))}
      title="Beavent Business"
    />
  );
}
