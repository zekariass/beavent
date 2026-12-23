import { Banner, Button, Icon, Text, useApp, type TextTone } from "@beavent/native";
import { elevation, layout, radius, space, type ColorToken } from "@beavent/ui";
import { useEffect, useEffectEvent } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { resultFeedback } from "@/door/feedback";

import type { ResultCopy, ResultTone } from "./result-copy";

const FILL: Record<ResultTone, { fill: ColorToken; icon: ColorToken; title: TextTone }> = {
  success: { fill: "successSubtle", icon: "success", title: "success" },
  info: { fill: "infoSubtle", icon: "info", title: "primary" },
  warning: { fill: "warningSubtle", icon: "warning", title: "warning" },
  danger: { fill: "dangerSubtle", icon: "danger", title: "danger" },
};

/** An admitted ticket clears itself after this long (EVENTS_MARKETPLACE_DESIGN.md §9.2); every other result waits. */
export const AUTO_DISMISS_MS = 1_500;

/**
 * The result of a scan (B-3): a full-width panel over the lower half of the screen, readable at arm's length.
 * Colour, icon and words each say it, never the colour alone. The subtle status fills keep the `text` contrast pairs of
 * `@beavent/ui`. An admitted ticket clears itself; the others wait for the staff member.
 */
export function ResultPanel({
  copy,
  nextLabel,
  onNext,
}: {
  copy: ResultCopy;
  nextLabel: string;
  onNext: () => void;
}) {
  const { colors } = useApp();
  const insets = useSafeAreaInsets();
  const spec = FILL[copy.tone];

  // The latest `onNext` without restarting the timer or the haptic when the caller's function changes.
  const dismiss = useEffectEvent(onNext);
  useEffect(() => {
    resultFeedback(copy.tone);
    if (!copy.autoDismiss) return;
    const timer = setTimeout(dismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [copy]);

  const content = (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[4] }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors[spec.fill],
          }}
        >
          <Icon name={copy.icon} size="lg" tone={spec.icon} />
        </View>
        <Text role="headline" tone={spec.title} accessibilityRole="header" style={{ flex: 1 }}>
          {copy.title}
        </Text>
      </View>
      {copy.name ? <Text role="bodyStrong">{copy.name}</Text> : null}
      {copy.ticket ? (
        <Text role="bodyMedium" tone="muted" numeric>
          {copy.ticket}
        </Text>
      ) : null}
      {copy.lines.map((line) =>
        copy.tone === "success" ? (
          <Banner key={line} tone="info">
            {line}
          </Banner>
        ) : (
          <Text key={line} role="body" tone="muted">
            {line}
          </Text>
        ),
      )}
    </View>
  );

  return (
    <View
      accessibilityLiveRegion="assertive"
      style={{
        position: "absolute",
        start: 0,
        end: 0,
        bottom: 0,
        backgroundColor: colors.surfaceRaised,
        borderTopStartRadius: radius.xl,
        borderTopEndRadius: radius.xl,
        paddingTop: space[6],
        paddingHorizontal: layout.gutter,
        paddingBottom: Math.max(insets.bottom, space[4]) + space[2],
        gap: space[4],
        ...elevation.overlay,
      }}
    >
      {copy.autoDismiss ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${copy.title}. ${nextLabel}`}
          onPress={onNext}
        >
          {content}
        </Pressable>
      ) : (
        <>
          {content}
          <Button label={nextLabel} size="lg" block onPress={onNext} />
        </>
      )}
    </View>
  );
}
