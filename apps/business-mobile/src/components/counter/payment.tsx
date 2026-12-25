import { problemMessage } from "@beavent/i18n";
import {
  Banner,
  Button,
  CheckRow,
  Chip,
  Icon,
  Section,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useState } from "react";
import { View } from "react-native";

import { birrText, minorOrZero } from "@/lib/money";

/** What the cashier has chosen to pay with: gift cards, the customer's credit, and the cash handed over. */
export function usePayment() {
  const [cards, setCards] = useState<string[]>([]);
  const [useBalance, setUseBalance] = useState(false);
  const [cash, setCash] = useState<string | null>(null);
  const valueUsed = cards.length > 0 || useBalance;
  return {
    cards,
    setCards,
    useBalance,
    setUseBalance: (on: boolean) => {
      setUseBalance(on);
      setCash(null);
    },
    cash,
    setCash,
    valueUsed,
    /** The figures for what is `owe` (minor units) at the counter. */
    figures(owe: number) {
      const handed = cash === null || cash.trim() === "" ? owe : minorOrZero(cash);
      return {
        handed,
        enough: valueUsed || handed >= owe,
        /** What to send as the cash handed over: null lets the cards and credit cover it. */
        tendered: owe > 0 && !valueUsed ? handed : cash && cash.trim() ? minorOrZero(cash) : null,
      };
    },
  };
}
export type Payment = ReturnType<typeof usePayment>;

/**
 * How the rest is paid: gift cards, the customer's credit, then cash with the change. When the drawer is closed (and no
 * card or credit covers it) it offers to open it right here.
 */
export function PaymentSection({
  payment,
  owe,
  currency,
  balanceMinor,
  drawerOpen,
  locationId,
  orgId,
  onDrawerOpened,
}: {
  payment: Payment;
  owe: number;
  currency: string;
  balanceMinor: number;
  drawerOpen: boolean;
  locationId: string;
  orgId: string;
  onDrawerOpened: () => void;
}) {
  const { t, language, api } = useApp();
  const money = (minor: number) => price(minor, currency, language);
  const [cardInput, setCardInput] = useState("");
  const [float, setFloat] = useState("0");
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const { handed, enough } = payment.figures(owe);

  const addCard = () => {
    const code = cardInput.trim();
    if (code && !payment.cards.includes(code)) payment.setCards([...payment.cards, code]);
    setCardInput("");
  };

  const openDrawer = async () => {
    setOpening(true);
    setOpenError(null);
    const { data, error } = await api.POST("/v1/orgs/{orgId}/cash-drawer/open", {
      params: { path: { orgId } },
      body: { locationId, openingFloatMinor: minorOrZero(float) },
    });
    setOpening(false);
    if (data) onDrawerOpened();
    else
      setOpenError(problemMessage(error, t, { language, fallback: t("counter.checkout.error") }));
  };

  return (
    <>
      {owe > 0 ? (
        <Section title={t("counter.checkout.pay")}>
          <TextField
            label={t("counter.checkout.card")}
            value={cardInput}
            onChangeText={setCardInput}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={40}
            returnKeyType="done"
            onSubmitEditing={addCard}
          />
          <View style={{ alignSelf: "flex-start" }}>
            <Button
              variant="secondary"
              label={t("counter.checkout.card.add")}
              disabled={!cardInput.trim()}
              onPress={addCard}
            />
          </View>
          {payment.cards.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
              {payment.cards.map((code) => (
                <Chip
                  key={code}
                  selected
                  label={`${t("counter.checkout.method.GIFT_CARD")} · ${code}  ×`}
                  onPress={() => payment.setCards(payment.cards.filter((c) => c !== code))}
                />
              ))}
            </View>
          ) : null}
          {balanceMinor > 0 ? (
            // The row carries its own gutter (it is made to run edge to edge), so it is pulled out to the screen edge.
            <View style={{ marginHorizontal: -space[4] }}>
              <CheckRow
                title={t("counter.checkout.credit", { amount: money(balanceMinor) })}
                checked={payment.useBalance}
                onPress={() => payment.setUseBalance(!payment.useBalance)}
              />
            </View>
          ) : null}
          {payment.valueUsed ? (
            <Text role="caption" tone="muted">
              {t("counter.checkout.valueFirst")}
            </Text>
          ) : null}
        </Section>
      ) : null}

      {owe > 0 ? (
        drawerOpen || payment.valueUsed ? (
          <Section>
            {drawerOpen ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                <Icon name="wallet" size="sm" tone="textMuted" />
                <Text role="caption" tone="muted">
                  {t("counter.checkout.drawerOpen")}
                </Text>
              </View>
            ) : null}
            <TextField
              label={t("counter.checkout.cash")}
              keyboardType="decimal-pad"
              value={payment.cash ?? (payment.valueUsed ? "" : birrText(owe))}
              onChangeText={payment.setCash}
            />
            {!payment.valueUsed ? (
              <Text role="bodyStrong" tone={enough ? "success" : "danger"} numeric>
                {enough
                  ? t("counter.checkout.change", { amount: money(handed - owe) })
                  : t("counter.checkout.short", { amount: money(owe - handed) })}
              </Text>
            ) : null}
          </Section>
        ) : (
          <Section>
            <Banner tone="info">{t("counter.checkout.drawerClosed")}</Banner>
            <TextField
              label={t("counter.checkout.float")}
              keyboardType="decimal-pad"
              value={float}
              onChangeText={setFloat}
            />
            {openError ? <Banner tone="danger">{openError}</Banner> : null}
            <Button
              block
              variant="secondary"
              loading={opening}
              label={t("counter.checkout.openDrawer")}
              onPress={openDrawer}
            />
          </Section>
        )
      ) : (
        <Text role="body" tone="muted">
          {t("counter.checkout.nothingDue")}
        </Text>
      )}
    </>
  );
}
