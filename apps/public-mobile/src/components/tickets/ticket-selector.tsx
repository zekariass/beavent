import { localized } from "@beavent/i18n";
import { Divider, StatusLabel, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { eventStartText, price } from "@beavent/venue";
import { View } from "react-native";

import type { AllInPrices } from "@/hooks/use-ticket-options";
import {
  selectedCount,
  sellable,
  stepQuantity,
  type Selection,
  type TicketOption,
} from "@/tickets/model.ts";

import { QuantityStepper } from "./quantity-stepper";

/** Past this many left a ticket type does not say how many (the number is only news when it is small). */
const SHOW_LEFT_AT = 10;

/**
 * The ticket types of a date with a stepper each (frame B4): the name, the all-in price, "Only 3 left", and for a type
 * that cannot be bought a word instead of the stepper (sold out, not on sale yet, ended, paused). Rows with dividers,
 * not cards (DD9). The caller owns the selection and the sticky bar; this only changes the numbers.
 */
export function TicketSelector({
  options,
  selection,
  onChange,
  allIn,
  maxPerOrder,
  timezone,
  sourceLanguage,
  disabled = false,
  readOnly = false,
}: {
  options: TicketOption[];
  selection: Selection;
  onChange: (next: Selection) => void;
  allIn: AllInPrices;
  /** The event's limit of tickets in one order. */
  maxPerOrder: number;
  /** The event's time zone, for "on sale from …". */
  timezone: string;
  sourceLanguage: string;
  /** The event is not selling (cancelled, postponed, paused …): the list is shown but nothing can be chosen. */
  disabled?: boolean;
  /** The list on the event page (Figma M-EV-02): names, states and all-in prices, no steppers. */
  readOnly?: boolean;
}) {
  const { t, language } = useApp();
  const room = Math.max(0, maxPerOrder - selectedCount(selection));

  const change = (o: TicketOption, direction: "more" | "fewer") => {
    const current = selection[o.id] ?? 0;
    const next = stepQuantity(o, current, direction, room);
    if (next === current) return;
    const copy = { ...selection };
    if (next > 0) copy[o.id] = next;
    else delete copy[o.id];
    onChange(copy);
  };

  return (
    <View>
      {options.map((o, k) => {
        const name = localized(o.name, language, sourceLanguage);
        const description = localized(o.description, language, sourceLanguage);
        const phase = o.phaseName ? localized(o.phaseName, language, sourceLanguage) : "";
        const can = !disabled && sellable(o);
        const quantity = selection[o.id] ?? 0;
        const inAll = allIn[o.id];
        const cost =
          o.pricing === "FREE"
            ? t("event.ticket.free")
            : o.pricing === "PAID"
              ? inAll
                ? t("tickets.select.allIn", {
                    price: price(inAll.totalMinor, o.currency, language),
                  })
                : price(o.priceMinor, o.currency, language)
              : t(o.pricing === "DONATION" ? "event.ticket.donation" : "event.ticket.pwyw", {
                  price: price(o.minPriceMinor ?? 0, o.currency, language),
                });
        const status =
          o.state === "SOLD_OUT" || (o.state === "ON_SALE" && o.left === 0)
            ? t("event.ticket.soldOut")
            : o.state === "ENDED"
              ? t("event.ticket.ended")
              : o.state === "PAUSED"
                ? t("event.ticket.paused")
                : o.state === "NOT_YET"
                  ? o.salesStartAt
                    ? t("event.ticket.notYet", {
                        time: eventStartText(o.salesStartAt, timezone, language),
                      })
                    : t("event.ticket.notYetPlain")
                  : null;
        const few = status === null && o.left !== undefined && o.left <= SHOW_LEFT_AT;
        const dim = o.state !== "ON_SALE" || (o.left !== undefined && o.left === 0);
        const facts = [
          o.admissionsPerUnit > 1 ? t("event.ticket.admits", { count: o.admissionsPerUnit }) : null,
          o.datesCovered ? t("tickets.select.dates", { count: o.datesCovered }) : null,
          o.minPerOrder > 1 ? t("events.checkout.minOrder", { count: o.minPerOrder }) : null,
          phase || null,
          o.unlocked ? t("events.checkout.code.unlocked") : null,
        ].filter(Boolean);
        return (
          <View key={o.id}>
            {k > 0 && <Divider inset={0} />}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space[3],
                paddingVertical: space[3],
              }}
            >
              <View style={{ flex: 1, gap: space[1] }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: space[2],
                  }}
                >
                  <Text role="bodyStrong" tone={dim ? "muted" : "default"}>
                    {name}
                  </Text>
                  {readOnly && (status || few) ? (
                    <StatusLabel
                      tone={
                        status
                          ? o.state === "SOLD_OUT" || o.left === 0
                            ? "danger"
                            : "neutral"
                          : "warning"
                      }
                      label={status ?? t("event.ticket.few")}
                    />
                  ) : null}
                </View>
                {readOnly ? null : (
                  <Text role="body" tone={dim ? "muted" : "default"} numeric>
                    {cost}
                  </Text>
                )}
                {description ? (
                  <Text role="bodySmall" tone="muted" lines={2}>
                    {description}
                  </Text>
                ) : null}
                {facts.length > 0 ? (
                  <Text role="bodySmall" tone="muted">
                    {facts.join(" · ")}
                  </Text>
                ) : null}
                {few && !readOnly ? (
                  <Text role="labelStrong" tone="warning">
                    {t("event.ticket.left", { count: o.left ?? 0 })}
                  </Text>
                ) : null}
              </View>
              {readOnly ? (
                <View style={{ alignItems: "flex-end", gap: space[0.5] }}>
                  <Text role="bodyStrong" tone={dim ? "muted" : "default"} numeric>
                    {o.pricing === "PAID" && inAll
                      ? price(inAll.totalMinor, o.currency, language)
                      : cost}
                  </Text>
                  {o.pricing === "PAID" && inAll && inAll.feesMinor > 0 && !dim ? (
                    <Text role="caption" tone="muted" numeric>
                      {t("event.ticket.includesFee", {
                        fee: price(inAll.feesMinor, o.currency, language),
                      })}
                    </Text>
                  ) : null}
                </View>
              ) : status ? (
                <StatusLabel
                  tone={o.state === "SOLD_OUT" || o.left === 0 ? "danger" : "neutral"}
                  label={status}
                />
              ) : can ? (
                <QuantityStepper
                  name={name}
                  value={quantity}
                  canMore={stepQuantity(o, quantity, "more", room) !== quantity}
                  onFewer={() => change(o, "fewer")}
                  onMore={() => change(o, "more")}
                />
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
