import type { DualText } from "@beavent/calendar";
import { BottomSheet, Button, Divider, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { View } from "react-native";

import type { AllInPrices, CodeNote } from "@/hooks/use-ticket-options";
import { selectedCount, type Selection, type TicketOption } from "@/tickets/model.ts";

import { CodeField } from "./code-field";
import { estimateMinor } from "./get-tickets-bar";
import { TicketSelector } from "./ticket-selector";

/**
 * Choose tickets (Figma M-EV-07): a bottom sheet over the event page with the ticket types and a stepper each, the
 * promo or access code link, and at its foot the all-in price of the choice and the one "Continue" to the checkout.
 * The page keeps the selection, so closing the sheet keeps what was chosen.
 */
export function ChooseTicketsSheet({
  visible,
  onClose,
  when,
  options,
  selection,
  onChange,
  allIn,
  maxPerOrder,
  timezone,
  sourceLanguage,
  unlock,
  onContinue,
}: {
  visible: boolean;
  onClose: () => void;
  /** The date of the event, both calendars and clocks, under the title. */
  when: DualText | null;
  options: TicketOption[];
  selection: Selection;
  onChange: (next: Selection) => void;
  allIn: AllInPrices;
  maxPerOrder: number;
  timezone: string;
  sourceLanguage: string;
  unlock: (code: string) => Promise<CodeNote>;
  onContinue: () => void;
}) {
  const { t, language } = useApp();
  const count = selectedCount(selection);
  const { minor, currency } = estimateMinor(selection, options, allIn);
  const total =
    minor === 0 && options.every((o) => o.pricing === "FREE" || (selection[o.id] ?? 0) === 0)
      ? t("event.ticket.free")
      : price(minor, currency, language);
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("events.sheet.title")}
      closeLabel={t("booking.close")}
      footer={
        <View style={{ gap: space[2] }}>
          <Divider inset={0} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[4] }}>
            <View style={{ flex: 1 }}>
              {count > 0 ? (
                <>
                  <Text role="title1" numeric>
                    {total}
                  </Text>
                  <Text role="caption" tone="muted">
                    {t("events.checkout.count", { count })} ·{" "}
                    {t("events.sheet.upTo", { count: maxPerOrder })}
                  </Text>
                </>
              ) : (
                <Text role="label" tone="muted">
                  {t("events.checkout.pickTickets")}
                </Text>
              )}
            </View>
            <Button label={t("booking.continue")} disabled={count === 0} onPress={onContinue} />
          </View>
        </View>
      }
    >
      {when ? (
        <Text role="label" tone="muted">
          {when.primary} · {when.secondary}
        </Text>
      ) : null}
      <TicketSelector
        options={options}
        selection={selection}
        onChange={onChange}
        allIn={allIn}
        maxPerOrder={maxPerOrder}
        timezone={timezone}
        sourceLanguage={sourceLanguage}
      />
      <CodeField unlock={unlock} />
    </BottomSheet>
  );
}
