import { isProblem, type Schemas } from "@beavent/api-client";
import { localized } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Button,
  CheckRow,
  Divider,
  OptionRow,
  SignInPanel,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

import { minOf, type TicketOption } from "@/tickets/model.ts";

import { QuantityStepper } from "./quantity-stepper";

type Entry = Schemas["EventWaitlistEntry"];

/**
 * Join the waitlist of a sold-out ticket type (frame M-EV-03): which ticket (only the sold-out ones), how many (within
 * what one order may take), and the consent to be told when tickets come back, which joining needs. Signed out, the
 * sheet asks for the sign-in first, in place (DD10). The page is told the new place once it is taken.
 */
export function JoinWaitlistSheet({
  visible,
  onClose,
  organizer,
  event,
  occurrenceId,
  options,
  maxPerOrder,
  sourceLanguage,
  onJoined,
  onChanged,
}: {
  visible: boolean;
  onClose: () => void;
  organizer: string;
  event: string;
  occurrenceId: string;
  /** The ticket types of the date; the sold-out ones can be waited for. */
  options: TicketOption[];
  /** The event's limit for one order. */
  maxPerOrder: number;
  sourceLanguage: string;
  onJoined: (entry: Entry) => void;
  /** The tickets changed meanwhile (they are on sale again, say): the page asks for them again. */
  onChanged: () => void;
}) {
  const { api, t, language, signedIn } = useApp();
  const soldOut = options.filter((o) => o.state === "SOLD_OUT");
  const [typeId, setTypeId] = useState<string | null>(null);
  const chosen = soldOut.find((o) => o.id === typeId) ?? soldOut[0];
  const low = chosen ? minOf(chosen) : 1;
  const high = chosen ? Math.max(low, Math.min(chosen.maxPerOrder, Math.max(1, maxPerOrder))) : 1;
  const [wanted, setWanted] = useState(1);
  const quantity = Math.min(Math.max(wanted, low), high);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const name = (o: TicketOption) => localized(o.name, language, sourceLanguage);

  async function join() {
    if (!chosen) return;
    if (!consent) {
      setProblem(t("event-waitlist.join.consentRequired"));
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await api.POST("/v1/me/event-waitlist", {
        body: {
          organizerSlug: organizer,
          eventSlug: event,
          occurrenceId,
          ticketTypeId: chosen.id,
          quantity,
          consent: true,
        },
      });
      if (data) {
        onJoined(data);
        return;
      }
      const code = isProblem(error) ? error.code : null;
      if (code === "CONFLICT") onChanged();
      setProblem(t(code === "RATE_LIMITED" ? "events.checkout.error.rate" : "error.generic"));
    } catch {
      setProblem(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("event-waitlist.join.title")}
      closeLabel={t("booking.close")}
      footer={
        signedIn === true && chosen ? (
          <Button
            block
            label={t("event-waitlist.join.submit")}
            loading={busy}
            onPress={() => void join()}
          />
        ) : undefined
      }
    >
      <Text role="body" tone="muted">
        {t("event-waitlist.join.intro")}
      </Text>
      {signedIn !== true ? (
        <View style={{ gap: space[3] }}>
          <Text role="bodyStrong">{t("event-waitlist.join.signIn")}</Text>
          <SignInPanel askName />
        </View>
      ) : chosen ? (
        <>
          <View style={{ gap: space[1] }}>
            <Text role="label" tone="muted">
              {t("event-waitlist.join.ticket")}
            </Text>
            {soldOut.length > 1 ? (
              <View style={{ marginHorizontal: -space[4] }}>
                {soldOut.map((o, k) => (
                  <View key={o.id}>
                    {k > 0 && <Divider />}
                    <OptionRow
                      title={name(o)}
                      selected={o.id === chosen.id}
                      onPress={() => setTypeId(o.id)}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <Text role="bodyStrong">{name(chosen)}</Text>
            )}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
            <Text role="body" style={{ flex: 1 }}>
              {t("event-waitlist.join.quantity")}
            </Text>
            <QuantityStepper
              name={name(chosen)}
              value={quantity}
              canMore={quantity < high}
              canFewer={quantity > low}
              onFewer={() => setWanted(Math.max(low, quantity - 1))}
              onMore={() => setWanted(Math.min(high, quantity + 1))}
            />
          </View>
          <View style={{ marginHorizontal: -space[4] }}>
            <CheckRow
              title={t("event-waitlist.join.consent")}
              checked={consent}
              onPress={() => {
                setConsent(!consent);
                setProblem(null);
              }}
            />
          </View>
          {problem ? <Banner tone="danger">{problem}</Banner> : null}
        </>
      ) : null}
    </BottomSheet>
  );
}
