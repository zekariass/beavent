import Link from "next/link";
import { tabLinkClass } from "@/components/business/ui";

/** A row of tabs that are links (the choice is in the page's address, so it can be shared and survives a refresh). */
export function Tabs({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly { href: string; text: string; current: boolean }[];
}) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.current ? "page" : undefined}
          className={tabLinkClass(tab.current)}
        >
          {tab.text}
        </Link>
      ))}
    </nav>
  );
}
