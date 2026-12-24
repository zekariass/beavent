import { layout, radius, space } from "@beavent/ui";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useApp } from "../app-context";

import { Icon, type IconName } from "./icon";
import { Divider } from "./list-row";
import { Text } from "./text";

/** A round 40 dp icon on a soft fill: `primary` for things to do (Sell, Cash drawer), `neutral` for the rest. */
export function IconCircle({
  icon,
  tone = "primary",
}: {
  icon: IconName;
  tone?: "primary" | "neutral";
}) {
  const { colors } = useApp();
  return (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tone === "primary" ? colors.primarySubtle : colors.surface,
      }}
    >
      <Icon name={icon} tone={tone === "primary" ? "primary" : "textMuted"} />
    </View>
  );
}

/**
 * Pulls a row that brings its own 16 dp padding (`OptionRow`, `SwitchRow`, `ListRow`) out to the screen edge, so its
 * text lines up with the screen's gutter. Put each such row in a `Bleed` inside `Rows`: the hairlines stay in the gutter.
 */
export function Bleed({ children }: { children: ReactNode }) {
  return <View style={{ marginHorizontal: -layout.gutter }}>{children}</View>;
}

/**
 * Rows on the page itself, separated by hairlines (DD9; Figma business app): no card, no inset — the rows sit inside
 * the screen's 16 dp gutters, so a row has no horizontal padding of its own. The first row has no line above it.
 */
export function Rows({
  children,
  bottomLine = true,
}: {
  children: ReactNode;
  bottomLine?: boolean;
}) {
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View>
      {rows.map((row, index) => (
        <Fragment key={row.key ?? index}>
          {index > 0 && <Divider inset={0} />}
          {row}
        </Fragment>
      ))}
      {bottomLine && rows.length > 0 ? <Divider inset={0} /> : null}
    </View>
  );
}

/**
 * One row: an optional leading element (an `IconCircle`), a title and a quieter line under it, a trailing text or
 * element (a count, an amount) and a chevron when it opens something.
 */
export function Row({
  title,
  subtitle,
  leading,
  trailing,
  trailingTone = "muted",
  chevron,
  onPress,
  titleRole = "body",
  accessibilityLabel,
}: {
  title: string;
  subtitle?: string | undefined;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** A string `trailing` is muted by default; `primary` is for counts that ask for attention, `strong` for amounts. */
  trailingTone?: "muted" | "primary" | "warning" | "strong";
  chevron?: boolean;
  onPress?: () => void;
  titleRole?: "body" | "bodyStrong";
  accessibilityLabel?: string;
}) {
  const { colors } = useApp();
  const content = (
    <>
      {leading}
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role={titleRole}>{title}</Text>
        {subtitle ? (
          <Text role="bodySmall" tone="muted">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {typeof trailing === "string" ? (
        <Text
          role={trailingTone === "muted" ? "body" : "bodyStrong"}
          tone={
            trailingTone === "primary"
              ? "primary"
              : trailingTone === "warning"
                ? "warning"
                : trailingTone === "muted"
                  ? "muted"
                  : "default"
          }
          numeric
        >
          {trailing}
        </Text>
      ) : (
        trailing
      )}
      {chevron ? <Icon name="chevron" size="sm" tone="textMuted" /> : null}
    </>
  );
  const style = {
    minHeight: 56,
    paddingVertical: space[3],
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[3],
  };
  return onPress ? (
    <Pressable
      accessibilityRole={chevron ? "link" : "button"}
      accessibilityLabel={accessibilityLabel ?? [title, subtitle].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => [style, pressed && { backgroundColor: colors.surfacePressed }]}
    >
      {content}
    </Pressable>
  ) : (
    // A row is one spoken unit, except when it carries a control of its own (a trailing button): an `accessible` parent
    // hides its children from VoiceOver and TalkBack, so the button could not be reached.
    <View
      style={style}
      accessible={trailing === undefined || typeof trailing === "string"}
      accessibilityLabel={accessibilityLabel}
    >
      {content}
    </View>
  );
}
