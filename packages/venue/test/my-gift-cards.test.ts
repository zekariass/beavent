import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultDisplayPreferences } from "@beavent/calendar";
import { createTranslator } from "@beavent/i18n";
import {
  giftCardRow as rowOf,
  giftCardSections,
  giftCardStatus,
  type GiftCardRow,
  type MyGiftCard,
} from "../src/my-gift-cards.ts";

const card = (over: Partial<MyGiftCard>): MyGiftCard => ({
  id: "c1",
  relation: "RECEIVED",
  codeLast4: "K7QX",
  initialMinor: 50_000,
  balanceMinor: 30_000,
  currency: "ETB",
  status: "ACTIVE",
  businessName: "Habesha Braids",
  businessSlug: "habesha-braids",
  locationId: "l1",
  locationName: "Bole",
  locationSlug: "bole",
  timezone: "Africa/Addis_Ababa",
  senderName: "Selam",
  recipientName: null,
  message: null,
  createdAt: "2026-12-01T08:00:00Z",
  deliverAt: null,
  deliveredAt: "2026-12-01T08:01:00Z",
  expiresAt: "2027-12-01T08:01:00Z",
  ...over,
});

/** Amounts print a no-break space after the symbol; the tests compare with a plain one. */
const plain = (text: string) => text.replaceAll("\u00a0", " ");
const plainRow = (row: GiftCardRow): GiftCardRow => ({
  ...row,
  trailing: plain(row.trailing),
  lines: row.lines.map(plain),
});

const giftCardRow = (...args: Parameters<typeof rowOf>) => plainRow(rowOf(...args));
const en = createTranslator("en");
const am = createTranslator("am");
const prefsEn = defaultDisplayPreferences("en");
const prefsAm = defaultDisplayPreferences("am");

test("cards fall into the sections a person looks for", () => {
  const sections = giftCardSections([
    card({ id: "a" }),
    card({ id: "b", status: "DEPLETED", balanceMinor: 0 }),
    card({ id: "c", relation: "SENT", balanceMinor: null, codeLast4: null }),
    card({ id: "d", relation: "OWN", status: "PENDING_DELIVERY" }),
    card({ id: "e", relation: "OWN" }),
    card({ id: "f", status: "EXPIRED" }),
    card({ id: "g", status: "VOID" }),
  ]);
  assert.deepEqual(
    sections.usable.map((c) => c.id),
    ["a", "e"],
  );
  assert.deepEqual(
    sections.ended.map((c) => c.id),
    ["b", "f", "g"],
  );
  assert.deepEqual(
    sections.sent.map((c) => c.id),
    ["c"],
  );
  assert.deepEqual(
    sections.waiting.map((c) => c.id),
    ["d"],
  );
});

test("a card to use shows what is left, who sent it, the end in both calendars and the last of the code", () => {
  const row = giftCardRow(card({}), "en", en, prefsEn);
  assert.equal(row.title, "Habesha Braids");
  assert.equal(row.trailing, "Br 300");
  assert.equal(row.amount, true);
  assert.deepEqual(row.lines.slice(0, 2), ["From Selam", "Br 300 left of Br 500"]);
  assert.match(row.lines[2]!, /^Valid until .+ · .+/);
  assert.equal(row.lines[3], "Code ending K7QX");
  assert.equal(row.location, "bole");
});

test("a card nobody has spent from does not say it has some left or repeat its amount", () => {
  const row = giftCardRow(card({ balanceMinor: 50_000, senderName: null }), "en", en, prefsEn);
  assert.equal(plain(row.trailing), "Br 500");
  assert.ok(!row.lines.some((l) => /Br 500/.test(plain(l))));
});

test("a card without an end says so; Amharic readers get the Ethiopian date first", () => {
  assert.equal(
    giftCardRow(card({ expiresAt: null }), "en", en, prefsEn).lines.includes("No end date"),
    true,
  );
  const row = giftCardRow(card({}), "am", am, prefsAm);
  assert.match(row.trailing, /^ብር 300$/);
  const ends = row.lines.find((l) => l.includes("·"))!;
  assert.match(ends, /2020|2019/, "an Ethiopian year comes first");
});

test("a card bought for someone else shows the amount, the person and where it stands, never a balance", () => {
  const row = giftCardRow(
    card({
      relation: "SENT",
      balanceMinor: null,
      codeLast4: null,
      recipientName: "Hiwot",
      senderName: null,
    }),
    "en",
    en,
    prefsEn,
  );
  assert.equal(row.trailing, "Br 500");
  assert.deepEqual(row.lines, ["For Hiwot", "Active"]);
  const waiting = giftCardRow(
    card({
      relation: "SENT",
      status: "PENDING_DELIVERY",
      balanceMinor: null,
      codeLast4: null,
      recipientName: "Hiwot",
      deliverAt: "2027-01-10T06:00:00Z",
    }),
    "en",
    en,
    prefsEn,
  );
  assert.match(waiting.lines[1]!, /^Sent on /);
});

test("ended cards say how they ended", () => {
  assert.equal(
    giftCardRow(card({ status: "DEPLETED", balanceMinor: 0 }), "en", en, prefsEn).trailing,
    "Used up",
  );
  const expired = giftCardRow(card({ status: "EXPIRED" }), "en", en, prefsEn);
  assert.equal(expired.trailing, "Expired");
  assert.match(expired.lines.join(" "), /Expired on /);
  assert.equal(giftCardRow(card({ status: "VOID" }), "en", en, prefsEn).trailing, "Cancelled");
  assert.equal(giftCardStatus("SOMETHING_NEW", en), "SOMETHING_NEW");
});
