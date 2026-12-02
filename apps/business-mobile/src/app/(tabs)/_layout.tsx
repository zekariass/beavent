import { BeaventTabs, type TabSpec } from "@beavent/native";

/**
 * Business app tabs (DD13, MARKETPLACE_NAVIGATION.md §6): Today (B-1), Calendar (B-2), Check-in (B-3), Sales (selling goods, the cash drawer; plan 4.6), More (B-5;
 * "My schedule", preferences). Check-in (B-3, the door scanner, plan 7.3) sits where DD13 puts it; filtering the tabs by the member's capabilities and event assignment is not built for any tab yet.
 */
const TABS: readonly TabSpec[] = [
  { name: "index", label: "nav.today", href: "/", sf: "clock", md: "schedule" },
  {
    name: "calendar",
    label: "nav.calendar",
    href: "/calendar",
    sf: "calendar",
    md: "calendar_month",
  },
  {
    name: "checkin",
    label: "door.tab",
    href: "/checkin",
    sf: "qrcode.viewfinder",
    md: "qr_code_scanner",
  },
  {
    name: "sales",
    label: "nav.sales",
    href: "/sales",
    sf: "creditcard",
    md: "point_of_sale",
  },
  { name: "more", label: "nav.more", href: "/more", sf: "ellipsis.circle", md: "more_horiz" },
];

export default function TabsLayout() {
  return <BeaventTabs tabs={TABS} title="Beavent Business" />;
}
