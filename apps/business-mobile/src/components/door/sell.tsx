import type { Schemas } from "@beavent/api-client";
import { localized, type Language, type MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  Section,
  StatusLabel,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { View } from "react-native";

import { Step } from "@/components/counter/product-picker";
import { Row, Rows } from "@/components/rows";
import { whenOf } from "@/lib/when";

export type Menu = Schemas["BoxOfficeMenu"];
export type Sold = Schemas["BoxOfficeSold"];
type Option = Menu["tickets"][number];

/**
 * What is being sold and where the cash goes (BZ11): the event, its date in the zone of the place, and whether the date's
 * cash drawer is open. Facts as sentences, not badges (DD9).
 */
export function SaleContext({ menu }: { menu: Menu }) {
  const { display } = useApp();
  const when = whenOf(menu.startsAt, display, menu.timezone);
  return (
    <Text
      role="title1"
      accessibilityRole="header"
      accessibilityLabel={`${menu.title}, ${when.line}`}
    >
      {`${menu.title} · ${when.day.primary}`}
    </Text>
  );
}

/** What a ticket costs on its row: free, or the price now. */
function priceText(option: Option, language: Language): string {
  return option.pricing === "FREE" ? "" : price(option.priceMinor, option.currency, language);
}

/** The ticket types of the date with a stepper each (rows with dividers, DD9); a type that cannot be sold says why. */
export function TicketPicker({
  menu,
  quantities,
  onChange,
}: {
  menu: Menu;
  quantities: Record<string, number>;
  onChange: (id: string, quantity: number) => void;
}) {
  const { t, language } = useApp();
  return (
    <View>
      {menu.tickets.map((o, k) => {
        const name = localized(o.name, language);
        const count = quantities[o.id] ?? 0;
        const sellable = o.state === "ON_SALE";
        const cap = Math.min(o.maxPerOrder, o.left ?? o.maxPerOrder);
        const note =
          o.state === "SOLD_OUT"
            ? t("door.sell.soldOut")
            : !sellable
              ? t("door.sell.notOnSale")
              : o.left != null
                ? t("door.sell.left", { count: o.left })
                : "";
        return (
          <View key={o.id}>
            {k > 0 && <Divider inset={0} />}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: space[3],
                paddingVertical: space[3],
              }}
            >
              <View style={{ flex: 1, gap: space[1] }}>
                <Text role="body" tone={sellable ? "default" : "muted"}>
                  {name}
                </Text>
                {o.state === "SOLD_OUT" ? null : (
                  <Text role="bodySmall" tone="muted" numeric>
                    {[o.pricing === "FREE" ? t("door.sell.free") : priceText(o, language), note]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                )}
              </View>
              {o.state === "SOLD_OUT" ? (
                <StatusLabel tone="danger" label={t("door.sell.soldOut")} />
              ) : (
                <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                  <Step
                    label={t("door.sell.remove", { name })}
                    glyph="−"
                    disabled={count === 0}
                    onPress={() => onChange(o.id, count - 1)}
                  />
                  <View style={{ minWidth: space[6], alignItems: "center" }}>
                    <Text role="bodyStrong" numeric>
                      {String(count)}
                    </Text>
                  </View>
                  <Step
                    label={t("door.sell.add", { name })}
                    glyph="+"
                    disabled={!sellable || count >= cap}
                    onPress={() => onChange(o.id, count + 1)}
                  />
                </View>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** The drawer is closed: paid tickets need the cash drawer of the date open (a float to start with). */
export function DrawerClosed({
  float,
  onFloat,
  busy,
  error,
  onOpen,
}: {
  float: string;
  onFloat: (text: string) => void;
  busy: boolean;
  error: string | null;
  onOpen: () => void;
}) {
  const { t } = useApp();
  return (
    <Section title={t("door.sell.drawerClosed")}>
      <Text role="body" tone="muted">
        {t("door.sell.drawerClosedBody")}
      </Text>
      <TextField
        label={t("door.sell.float")}
        value={float}
        onChangeText={onFloat}
        keyboardType="decimal-pad"
        error={error}
      />
      <Button
        variant="secondary"
        label={t("door.sell.openDrawer")}
        loading={busy}
        onPress={onOpen}
      />
    </Section>
  );
}

/** The sale is made: the codes of the tickets, the change, how the text went. */
export function SoldView({
  sold,
  phone,
  onAnother,
}: {
  sold: Sold;
  phone: string;
  onAnother: () => void;
}) {
  const { t, language } = useApp();
  const money = (minor: number) => price(minor, sold.currency, language);
  return (
    <View style={{ gap: space[6] }}>
      <View accessibilityLiveRegion="polite" style={{ gap: space[2] }}>
        <Text role="headline">{t("door.sell.done.title")}</Text>
        <Text role="body" numeric>
          {sold.totalMinor > 0
            ? t("door.sell.done.total", { amount: money(sold.totalMinor), order: sold.orderNumber })
            : t("door.sell.done.free", { order: sold.orderNumber })}
        </Text>
        {sold.changeMinor > 0 ? (
          <Text role="title2" numeric>
            {t("door.sell.done.change", { amount: money(sold.changeMinor) })}
          </Text>
        ) : null}
        {sold.receiptNumber ? (
          <Text role="label" tone="muted" numeric>
            {t("door.sell.done.receipt", { number: sold.receiptNumber })}
          </Text>
        ) : null}
        {sold.replayed ? <Banner tone="info">{t("door.sell.done.replayed")}</Banner> : null}
        {sold.sms === "SENT" ? (
          <Banner tone="success">{t("door.sell.done.sms.SENT", { phone })}</Banner>
        ) : sold.sms === "FAILED" ? (
          <Banner tone="warning">{t("door.sell.done.sms.FAILED")}</Banner>
        ) : null}
      </View>
      <Section title={t("door.sell.done.codes")}>
        <Text role="body" tone="muted">
          {t("door.sell.done.codesBody")}
        </Text>
        <Rows>
          {sold.tickets.map((ticket) => (
            <Row
              key={ticket.id}
              title={ticket.serial}
              subtitle={[localized(ticket.ticketType.name, language), ticket.holderName ?? ""]
                .filter(Boolean)
                .join(" · ")}
              accessibilityLabel={`${ticket.serial}, ${localized(ticket.ticketType.name, language)}`}
            />
          ))}
        </Rows>
      </Section>
      <Button size="lg" block label={t("door.sell.another")} onPress={onAnother} />
    </View>
  );
}

export const FAILURE_KEYS: Record<string, MessageKey> = {
  soldOut: "door.sell.error.soldOut",
  drawer: "door.sell.error.drawer",
  offline: "door.sell.error.offline",
  cash: "door.sell.error.cash",
  reused: "door.sell.error.reused",
  generic: "door.sell.error.generic",
};
