import { LANGUAGE_NAMES } from "@beavent/i18n";
import { BottomSheet, Button, Chip, Text, languageChoices, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import {
  addDays,
  AUDIENCES,
  PARTS,
  PRICE_CEILINGS_ETB,
  price,
  RATINGS,
  todayIn,
  withFilters,
  type Audience,
  type Filters,
  type Part,
  type Sort,
} from "@beavent/venue";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { fetchPlaces, MARKET } from "../../lib/places";

const SORTS: Sort[] = ["RECOMMENDED", "NEWEST", "LOWEST_PRICE"];

/**
 * Sort and filters of the results (S-02 filter sheet): choices change a draft, the footer shows how many places that
 * would give and applies it (on a phone, filters apply on confirm). Mount it fresh for each opening (`key`).
 */
export function FilterSheet({
  visible,
  filters,
  scope,
  onApply,
  onClose,
}: {
  visible: boolean;
  filters: Filters;
  /** What the page itself fixes (a category's results), so the count matches. */
  scope: { category?: string };
  onApply: (filters: Filters) => void;
  onClose: () => void;
}) {
  const { api, t, language } = useApp();
  const [draft, setDraft] = useState(filters);
  const [count, setCount] = useState<number | null>(null);
  const set = (patch: Partial<Filters>) => setDraft((d) => withFilters(d, patch));
  const today = todayIn(MARKET.timeZone);
  const tomorrow = addDays(today, 1);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchPlaces(api, draft, { limit: 1, category: scope.category })
        .then((page) => !cancelled && setCount(page.total ?? page.items.length))
        .catch(() => !cancelled && setCount(null));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, draft, scope.category, visible]);

  /** One filter: its title and its choices as a wrapping row of chips (Figma M-SR-04). */
  const group = (
    title: string,
    chips: { label: string; selected: boolean; onPress: () => void }[],
  ) => (
    <View key={title} style={{ gap: space[2] }}>
      <Text role="title2" accessibilityRole="header">
        {title}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {chips.map((c) => (
          <Chip key={c.label} label={c.label} selected={c.selected} onPress={c.onPress} />
        ))}
      </View>
    </View>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("filter.label")}
      closeLabel={t("filter.close")}
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
          <Button
            flush
            variant="tertiary"
            label={t("filter.clear")}
            onPress={() =>
              setDraft(
                withFilters(draft, {
                  sort: undefined,
                  date: undefined,
                  part: undefined,
                  maxPrice: undefined,
                  minRating: undefined,
                  openNow: undefined,
                  atHome: undefined,
                  audience: undefined,
                  language: undefined,
                  area: undefined,
                }),
              )
            }
          />
          <View style={{ flex: 1 }}>
            <Button
              block
              label={count === 0 ? t("filter.show.none") : t("filter.show", { count: count ?? 0 })}
              disabled={count === 0}
              onPress={() => {
                onApply(draft);
                onClose();
              }}
            />
          </View>
        </View>
      }
    >
      {group(
        t("filter.sort"),
        SORTS.map((s) => ({
          label: t(`filter.sort.${s}`),
          selected: (draft.sort ?? "RECOMMENDED") === s,
          onPress: () => set({ sort: s === "RECOMMENDED" ? undefined : s }),
        })),
      )}

      {group(t("search.when"), [
        {
          label: t("search.anyDate"),
          selected: draft.date === undefined,
          onPress: () => set({ date: undefined, part: undefined }),
        },
        {
          label: t("filter.when.today"),
          selected: draft.date === today,
          onPress: () => set({ date: today }),
        },
        {
          label: t("filter.when.tomorrow"),
          selected: draft.date === tomorrow,
          onPress: () => set({ date: tomorrow }),
        },
      ])}
      {draft.date
        ? group(t("filter.timeOfDay"), [
            {
              label: t("search.anyPart"),
              selected: draft.part === undefined,
              onPress: () => set({ part: undefined }),
            },
            ...PARTS.map((p) => ({
              label: t(`booking.time.${p.toLowerCase() as "morning" | "afternoon" | "evening"}`),
              selected: draft.part === p,
              onPress: () => set({ part: p as Part }),
            })),
          ])
        : null}

      {group(t("filter.price"), [
        {
          label: t("filter.price.any"),
          selected: draft.maxPrice === undefined,
          onPress: () => set({ maxPrice: undefined }),
        },
        ...PRICE_CEILINGS_ETB.map((etb) => ({
          label: t("filter.price.under", { amount: price(etb * 100, "ETB", language) }),
          selected: draft.maxPrice === etb * 100,
          onPress: () => set({ maxPrice: etb * 100 }),
        })),
      ])}

      {group(t("filter.rating"), [
        {
          label: t("filter.rating.any"),
          selected: draft.minRating === undefined,
          onPress: () => set({ minRating: undefined }),
        },
        ...RATINGS.map((r) => ({
          label: t("filter.rating.from", { rating: r }),
          selected: draft.minRating === r,
          onPress: () => set({ minRating: r }),
        })),
      ])}

      {group(t("filter.for"), [
        {
          label: t("filter.for.any"),
          selected: draft.audience === undefined,
          onPress: () => set({ audience: undefined }),
        },
        ...AUDIENCES.map((a) => ({
          label: t(`filter.for.${a}`),
          selected: draft.audience === a,
          onPress: () => set({ audience: a as Audience }),
        })),
      ])}

      {group(t("filter.language"), [
        {
          label: t("filter.language.any"),
          selected: draft.language === undefined,
          onPress: () => set({ language: undefined }),
        },
        ...languageChoices(draft.language).map((l) => ({
          label: LANGUAGE_NAMES[l],
          selected: draft.language === l,
          onPress: () => set({ language: l }),
        })),
      ])}

      {group(t("filter.more"), [
        {
          label: t("filter.openNow"),
          selected: draft.openNow === true,
          onPress: () => set({ openNow: draft.openNow ? undefined : true }),
        },
        {
          label: t("filter.atHome"),
          selected: draft.atHome === true,
          onPress: () => set({ atHome: draft.atHome ? undefined : true }),
        },
      ])}
    </BottomSheet>
  );
}
