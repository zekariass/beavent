import { localized } from "@beavent/i18n";
import { Banner, Button, Section, SkeletonRows, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { View } from "react-native";

import { Row, Rows } from "@/components/rows";
import { useLiveCounters } from "@/door/live";
import { useDoor } from "@/door/provider";
import { useNow } from "@/door/use-now";

import { ageText } from "./status";

/**
 * Who is in and who is still to come, for the whole door and for each ticket and gate (plan 7.4). Asked from the
 * server every few seconds while the phone is online; offline it keeps the last numbers and says how old they are.
 */
export function LiveCounters() {
  const { t, language } = useApp();
  const door = useDoor();
  const { counters, reload } = useLiveCounters();
  const now = useNow(5_000);

  if (counters.state === "loading")
    return (
      <Section title={t("door.live.title")}>
        <SkeletonRows count={4} />
      </Section>
    );
  if (counters.state === "error")
    return (
      <Section title={t("door.live.title")}>
        <Banner tone="warning">{t("door.live.error")}</Banner>
        <Button variant="secondary" label={t("door.sync.retry")} onPress={reload} />
      </Section>
    );

  const { data } = counters;
  const date =
    data.dates.find((d) => d.occurrenceId === door.occurrence?.id) ?? data.dates[0] ?? undefined;
  if (!date)
    return (
      <Section title={t("door.live.title")}>
        <Text role="body" tone="muted">
          {t("door.live.empty")}
        </Text>
      </Section>
    );
  const totals = date.totals;
  const n = (value: number) => String(value);
  return (
    <Section title={t("door.live.title")}>
      <View accessibilityLiveRegion="polite" style={{ gap: space[1] }}>
        <Text role="bodySmall" tone="muted" numeric>
          {counters.stale
            ? t("door.live.old", { age: ageText(counters.at, now, t) })
            : t("door.live.updated", { age: ageText(counters.at, now, t) })}
        </Text>
      </View>
      {counters.stale ? <Banner tone="warning">{t("door.live.offline")}</Banner> : null}
      {totals.sold === 0 ? (
        <Text role="body" tone="muted">
          {t("door.live.empty")}
        </Text>
      ) : (
        <>
          <Rows>
            <Row title={t("door.live.inside")} trailing={n(totals.inside)} trailingTone="strong" />
            <Row
              title={t("door.live.remaining")}
              trailing={n(totals.remaining)}
              trailingTone="strong"
            />
            <Row
              title={t("door.live.admitted")}
              trailing={n(totals.admitted)}
              trailingTone="strong"
            />
            <Row title={t("door.live.sold")} trailing={n(totals.sold)} trailingTone="strong" />
            {date.gates.map((gate) => (
              <Row
                key={gate.gate ?? "-"}
                title={gate.gate ?? t("door.live.noGate")}
                trailing={t("door.live.gateCounts", {
                  entries: gate.admitted + gate.readmitted,
                  exits: gate.exited,
                })}
              />
            ))}
          </Rows>
          {date.types.length > 1 ? (
            <View style={{ gap: space[2] }}>
              <Text role="label" tone="muted">
                {t("door.live.types")}
              </Text>
              <Rows>
                {date.types.map((type) => (
                  <Row
                    key={type.ticketTypeId}
                    title={localized(type.name, language)}
                    subtitle={t("door.live.typeCounts", {
                      inside: type.counts.inside,
                      remaining: type.counts.remaining,
                    })}
                    trailing={n(type.counts.sold)}
                    trailingTone="strong"
                    accessibilityLabel={`${localized(type.name, language)}: ${t(
                      "door.live.typeCounts",
                      { inside: type.counts.inside, remaining: type.counts.remaining },
                    )}, ${type.counts.sold}`}
                  />
                ))}
              </Rows>
            </View>
          ) : null}
        </>
      )}
    </Section>
  );
}
