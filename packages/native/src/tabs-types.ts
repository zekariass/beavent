import type { MessageKey } from "@beavent/i18n";

import type { IconName } from "./ui/icon";

/** One tab: the route name inside the tabs group, its translated label, web href and platform symbols. */
export interface TabSpec {
  /** File name of the screen in the tabs group (`index`, `bookings` …). */
  name: string;
  label: MessageKey;
  /** URL of the tab on the web build. */
  href: string;
  /** Lucide icon of the tab (the gradient pill sits behind it when the tab is active). Defaults to `more`. */
  icon?: IconName;
  /**
   * @deprecated The bar is drawn by Beavent (Lucide icon in a gradient pill), no longer by the system tab bar; `sf` and
   * `md` are ignored and kept so existing tab definitions compile.
   */
  sf?: string | { default?: string; selected: string };
  /** @deprecated See `sf`. */
  md?: string;
  /** The person may not use this tab (the app filters its tabs by capability, DD13): it is left out of the bar. */
  hidden?: boolean;
}

export interface BeaventTabsProps {
  tabs: readonly TabSpec[];
  /** Brand text on the web build's top bar (defaults to the app name). */
  title?: string;
}
