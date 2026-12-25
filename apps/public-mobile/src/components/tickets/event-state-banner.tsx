import { Icon, Text, useApp, type IconName } from "@beavent/native";
import { radius, space, type ColorToken } from "@beavent/ui";
import { eventStartText } from "@beavent/venue";
import type { ReactNode } from "react";
import { View } from "react-native";

import type { SaleState } from "@/tickets/model.ts";

const TONE: Record<
  Exclude<SaleState, "open">,
  { fill: ColorToken; icon: ColorToken; name: IconName }
> = {
  soldOut: { fill: "infoSubtle", icon: "info", name: "info" },
  notYet: { fill: "warningSubtle", icon: "warning", name: "info" },
  ended: { fill: "infoSubtle", icon: "info", name: "info" },
  paused: { fill: "warningSubtle", icon: "warning", name: "info" },
  postponed: { fill: "warningSubtle", icon: "warning", name: "warning" },
  cancelled: { fill: "dangerSubtle", icon: "danger", name: "error" },
  over: { fill: "infoSubtle", icon: "info", name: "info" },
  closed: { fill: "infoSubtle", icon: "info", name: "info" },
};

/**
 * What the event page says when tickets cannot be bought, or the event is not happening as planned (frames EV1 to EV4):
 * sold out, not on sale yet, cancelled, postponed, paused, ended. Nothing renders for `open`. The words are the title
 * and the body; the colour only helps. `yours` is for a person who holds tickets for the event: a cancelled event then
 * tells them what happened to their money, a postponed one that their tickets stay valid. Actions (track the refund,
 * keep or refund) are passed as `children`, so the page decides where they go.
 */
export function EventStateBanner({
  state,
  timezone,
  salesAt,
  newStartsAt,
  yours = false,
  refundOpen = true,
  body: bodyText,
  children,
}: {
  state: SaleState;
  /** The event's time zone, for the dates in the text. */
  timezone: string;
  /** When tickets go on sale (`notYet`). */
  salesAt?: string | undefined;
  /** The new date of a postponed event. */
  newStartsAt?: string | undefined;
  /** The person holds tickets for this event. */
  yours?: boolean;
  /** A postponed event: a holder may still ask for the money back (the body then says so). */
  refundOpen?: boolean;
  /** Says what the person can do instead of the usual line (sold out with a waitlist, not on sale with "Remind me"). */
  body?: string | undefined;
  children?: ReactNode;
}) {
  const { t, language, colors } = useApp();
  if (state === "open") return null;
  const spec = TONE[state];

  let title: string;
  let body: string | null = null;
  switch (state) {
    case "soldOut":
      title = t("tickets.state.soldOut.title");
      body = t("tickets.state.soldOut.body");
      break;
    case "notYet":
      title = salesAt
        ? t("tickets.state.notYet.title", { time: eventStartText(salesAt, timezone, language) })
        : t("tickets.state.notYet.titlePlain");
      body = t("tickets.state.notYet.body");
      break;
    case "cancelled":
      title = t("tickets.state.cancelled.title");
      body = yours ? t("tickets.state.cancelled.yours") : t("tickets.state.cancelled.body");
      break;
    case "postponed":
      title = newStartsAt
        ? t("tickets.state.postponed.title", {
            time: eventStartText(newStartsAt, timezone, language),
          })
        : t("tickets.state.postponed.titlePlain");
      body = yours ? t(refundOpen ? "tickets.state.postponed.body" : "web.event.kept") : null;
      break;
    case "paused":
      title = t("event.status.SALES_PAUSED");
      break;
    case "ended":
      title = t("events.checkout.unavailable.ENDED");
      break;
    case "over":
      title = t("event.status.COMPLETED");
      break;
    default:
      title = t("events.checkout.closed");
  }
  if (bodyText) body = bodyText;

  return (
    <View
      accessibilityRole={state === "cancelled" ? "alert" : undefined}
      style={{
        gap: space[3],
        padding: space[4],
        borderRadius: radius.lg,
        backgroundColor: colors[spec.fill],
      }}
    >
      <View style={{ flexDirection: "row", gap: space[3], alignItems: "flex-start" }}>
        <Icon name={spec.name} tone={spec.icon} />
        <View style={{ flex: 1, gap: space[1] }}>
          <Text role="bodyStrong" accessibilityRole="header">
            {title}
          </Text>
          {body ? <Text role="label">{body}</Text> : null}
        </View>
      </View>
      {children}
    </View>
  );
}
