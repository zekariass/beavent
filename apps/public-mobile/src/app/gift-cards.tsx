import {
  EmptyState,
  Group,
  ListRow,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { giftCardRow, giftCardSections, type MyGiftCard } from "@beavent/venue/gift-cards";
import { Stack, useRouter } from "expo-router";
import { View } from "react-native";

import { useMyGiftCards } from "../hooks/use-my-gift-cards";

/**
 * Gift cards (Account): the cards the person bought or was sent. What is left and when it ends, in both calendars;
 * a card is recognised by its business and the end of its code (a code is never shown again after it was sent).
 */
export default function GiftCardsScreen() {
  const { t, language, display, signedIn } = useApp();
  const router = useRouter();
  const { state, retry } = useMyGiftCards();

  const rows = (cards: MyGiftCard[]) => (
    <Group>
      {cards.map((card) => {
        const row = giftCardRow(card, language, t, display);
        return (
          <ListRow
            key={row.id}
            title={row.title}
            subtitle={row.lines.join("\n")}
            trailing={row.trailing}
            trailingTone={row.amount ? "strong" : "muted"}
            chevron
            onPress={() =>
              router.push(
                row.location ? `/b/${row.business}/${row.location}` : `/b/${row.business}`,
              )
            }
          />
        );
      })}
    </Group>
  );

  const sections = state.status === "ready" ? giftCardSections(state.cards) : null;
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("giftcards.title") }} />
      {!signedIn ? (
        <EmptyState
          title={t("giftcards.title")}
          body={t("myGiftCards.signedOut")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      ) : state.status === "loading" ? (
        <SkeletonRows count={3} />
      ) : state.status === "offline" || state.status === "error" ? (
        <EmptyState
          title={state.status === "offline" ? t("error.offline") : t("myGiftCards.error")}
          action={{ label: t("action.retry"), onPress: retry }}
        />
      ) : state.cards.length === 0 ? (
        <EmptyState title={t("myGiftCards.empty.title")} body={t("myGiftCards.empty.body")} />
      ) : (
        <>
          {sections && sections.usable.length > 0 ? (
            <Section title={t("myGiftCards.usable")}>
              <View style={{ gap: space[3] }}>
                <Text role="label" tone="muted">
                  {t("myGiftCards.useHint")}
                </Text>
                {rows(sections.usable)}
              </View>
            </Section>
          ) : null}
          {sections && sections.waiting.length > 0 ? (
            <Section title={t("myGiftCards.waiting")}>{rows(sections.waiting)}</Section>
          ) : null}
          {sections && sections.sent.length > 0 ? (
            <Section title={t("myGiftCards.sent")}>{rows(sections.sent)}</Section>
          ) : null}
          {sections && sections.ended.length > 0 ? (
            <Section title={t("myGiftCards.ended")}>{rows(sections.ended)}</Section>
          ) : null}
        </>
      )}
    </Screen>
  );
}
