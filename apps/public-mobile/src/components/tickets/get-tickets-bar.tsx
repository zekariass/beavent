import { Button, Text, useApp } from "@beavent/native";
import { price } from "@beavent/venue";
import { View } from "react-native";

import { selectedCount, type Selection, type TicketOption } from "@/tickets/model.ts";
import type { AllInPrices } from "@/hooks/use-ticket-options";

import { StickyBar } from "./sticky-bar";

/** What the chosen tickets cost, all in where the all-in price is known; the review has the exact total. */
export function estimateMinor(
  selection: Selection,
  options: TicketOption[],
  allIn: AllInPrices,
): { minor: number; currency: string } {
  let minor = 0;
  let currency = options[0]?.currency ?? "ETB";
  for (const o of options) {
    const n = selection[o.id] ?? 0;
    if (n <= 0) continue;
    currency = o.currency;
    minor += n * (o.pricing === "FREE" ? 0 : (allIn[o.id]?.totalMinor ?? o.priceMinor));
  }
  return { minor, currency };
}

/**
 * The sticky "Get tickets" bar of the event page (frame B4): the count and the price on the left, the one primary action
 * on the right. Nothing chosen: the action is off and the line says what to do.
 */
export function GetTicketsBar({
  selection,
  options,
  allIn,
  onPress,
  disabled = false,
  loading = false,
}: {
  selection: Selection;
  options: TicketOption[];
  allIn: AllInPrices;
  onPress: () => void;
  /** The event is not selling right now. */
  disabled?: boolean;
  loading?: boolean;
}) {
  const { t, language } = useApp();
  const count = selectedCount(selection);
  const { minor, currency } = estimateMinor(selection, options, allIn);
  const total =
    minor === 0 && options.every((o) => o.pricing === "FREE" || (selection[o.id] ?? 0) === 0)
      ? t("event.ticket.free")
      : price(minor, currency, language);
  return (
    <StickyBar>
      <View style={{ flex: 1 }}>
        {count > 0 ? (
          <>
            <Text role="bodyStrong" numeric>
              {total}
            </Text>
            <Text role="caption" tone="muted">
              {t("events.checkout.count", { count })}
            </Text>
          </>
        ) : (
          <Text role="caption" tone="muted">
            {t("events.checkout.pickTickets")}
          </Text>
        )}
      </View>
      <Button
        label={t("tickets.bar.get")}
        disabled={disabled || count === 0}
        loading={loading}
        onPress={onPress}
      />
    </StickyBar>
  );
}
