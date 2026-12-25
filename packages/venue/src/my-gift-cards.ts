// "Gift cards" in the account (consumer app and website): the cards a person bought or was sent, how a row reads, and
// the sections they fall into. Pure functions shared by the website and the consumer app, so both say the same thing.
// A code is never part of what the API sends (none is kept): a card is recognised by the business and the last four
// characters of its code.
import type { Schemas } from "@beavent/api-client";
import { formatDualDate, type DisplayPreferences } from "@beavent/calendar";
import type { Language, MessageKey, Translate } from "@beavent/i18n";
import { price } from "./index.ts";

export type MyGiftCard = Schemas["MyGiftCard"];

/** The sections of the list, in the order they are shown. */
export interface GiftCardSections {
  /** Cards for the person to spend: delivered and with something left. */
  usable: MyGiftCard[];
  /** Cards for the person that are used up, expired or cancelled. */
  ended: MyGiftCard[];
  /** Cards the person bought for someone else. */
  sent: MyGiftCard[];
  /** Cards for the person that wait for their delivery date (bought for oneself, scheduled). */
  waiting: MyGiftCard[];
}

/** Sorts the cards into sections; each keeps the order it came in (newest first). */
export function giftCardSections(cards: readonly MyGiftCard[]): GiftCardSections {
  const sections: GiftCardSections = { usable: [], ended: [], sent: [], waiting: [] };
  for (const card of cards) {
    if (card.relation === "SENT") sections.sent.push(card);
    else if (card.status === "ACTIVE") sections.usable.push(card);
    else if (card.status === "PENDING_DELIVERY") sections.waiting.push(card);
    else sections.ended.push(card);
  }
  return sections;
}

const STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  PENDING_DELIVERY: "giftcards.status.PENDING_DELIVERY",
  ACTIVE: "giftcards.status.ACTIVE",
  DEPLETED: "giftcards.status.DEPLETED",
  EXPIRED: "giftcards.status.EXPIRED",
  VOID: "giftcards.status.VOID",
};

/** The name of a card's state; a state this version does not know is shown as it came. */
export function giftCardStatus(status: string, t: Translate): string {
  const key = STATUS_KEYS[status];
  return key ? t(key) : status;
}

/** One card as a row: the business, the amount on the right, and short lines beneath. */
export interface GiftCardRow {
  id: string;
  title: string;
  /** The balance (usable cards), the amount (waiting and sent cards) or the state (ended cards). */
  trailing: string;
  /** The trailing text is an amount (strong), not a state. */
  amount: boolean;
  lines: string[];
  /** Where the card can be spent: the place's page. */
  business: string;
  location: string | null;
}

/** A date in both calendars, the preferred one first, in the card's own place's time zone. */
function dual(instant: string, card: MyGiftCard, prefs: DisplayPreferences): string {
  const text = formatDualDate(
    instant,
    { ...prefs, timeZone: card.timezone ?? prefs.timeZone },
    { year: true },
  );
  return `${text.primary} · ${text.secondary}`;
}

/**
 * The row of a card. `prefs` is how the reader sees dates (calendar and language); each date is shown in the zone of the
 * card's place.
 */
export function giftCardRow(
  card: MyGiftCard,
  language: Language,
  t: Translate,
  prefs: DisplayPreferences,
): GiftCardRow {
  const lines: string[] = [];
  const amount = price(card.initialMinor, card.currency, language);
  let trailing = giftCardStatus(card.status, t);
  let isAmount = false;
  if (card.relation === "SENT") {
    if (card.recipientName) lines.push(t("giftcards.list.to", { name: card.recipientName }));
    lines.push(
      card.status === "PENDING_DELIVERY" && card.deliverAt
        ? t("giftcards.list.sendsOn", { date: dual(card.deliverAt, card, prefs) })
        : giftCardStatus(card.status, t),
    );
    trailing = amount;
    isAmount = true;
  } else if (card.status === "ACTIVE") {
    trailing = price(card.balanceMinor ?? card.initialMinor, card.currency, language);
    isAmount = true;
    if (card.relation === "RECEIVED" && card.senderName)
      lines.push(t("myGiftCards.from", { name: card.senderName }));
    lines.push(
      card.balanceMinor != null && card.balanceMinor !== card.initialMinor
        ? t("giftcards.list.left", { amount: trailing, initial: amount })
        : amount,
    );
    lines.push(
      card.expiresAt
        ? t("giftcards.list.endsOn", { date: dual(card.expiresAt, card, prefs) })
        : t("myGiftCards.noExpiry"),
    );
    if (card.codeLast4) lines.push(t("myGiftCards.codeEnds", { last4: card.codeLast4 }));
  } else if (card.status === "PENDING_DELIVERY") {
    trailing = amount;
    isAmount = true;
    lines.push(
      card.deliverAt
        ? t("giftcards.list.sendsOn", { date: dual(card.deliverAt, card, prefs) })
        : t("giftcards.status.PENDING_DELIVERY"),
    );
  } else {
    if (card.relation === "RECEIVED" && card.senderName)
      lines.push(t("myGiftCards.from", { name: card.senderName }));
    lines.push(
      card.status === "EXPIRED" && card.expiresAt
        ? t("myGiftCards.expiredOn", { date: dual(card.expiresAt, card, prefs) })
        : amount,
    );
    if (card.codeLast4) lines.push(t("myGiftCards.codeEnds", { last4: card.codeLast4 }));
  }
  return {
    id: card.id,
    title: card.businessName,
    trailing,
    amount: isAmount,
    lines,
    business: card.businessSlug,
    location: card.locationSlug ?? null,
  };
}
