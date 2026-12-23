import { layout, radius, space } from "@beavent/ui";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Checkbox, Radio, Switch } from "./controls";
import { Icon, type IconName } from "./icon";
import { Text } from "./text";

/** Hairline divider inset to where the row text starts. */
export function Divider({ inset = space[4] }: { inset?: number }) {
  const { colors } = useApp();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: colors.border,
        marginStart: inset,
      }}
    />
  );
}

/**
 * Inset grouped list on `surface` — only for settings and account screens (SCREEN_DESIGN_STANDARDS.md §2.10).
 * Rows are separated by hairline dividers.
 */
export function Group({ children }: { children: ReactNode }) {
  const { colors } = useApp();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, overflow: "hidden" }}>
      {rows.map((row, index) => (
        <Fragment key={row.key ?? index}>
          {index > 0 && <Divider />}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /** Text or element shown at the trailing edge. */
  trailing?: ReactNode;
  /** A string `trailing` is muted by default (a setting's value); `strong` is for prices and amounts, `warning` for "Due now". */
  trailingTone?: "muted" | "strong" | "warning";
  /** Icon before the text (an address's pin). */
  leadingIcon?: IconName;
  /** Draw the leading icon in a 40 dp round primary-subtle badge (Figma Bookings: a ticket, a gift). */
  leadingBadge?: boolean;
  /** Navigation rows show a chevron. */
  onPress?: () => void;
  chevron?: boolean;
  tone?: "default" | "danger";
  accessibilityLabel?: string;
};

/** A list row (COMPONENT_GUIDELINES.md §4.3): min 56 dp, title + optional subtitle, one trailing element. */
export function ListRow({
  title,
  subtitle,
  trailing,
  trailingTone = "muted",
  leadingIcon,
  leadingBadge,
  onPress,
  chevron,
  tone = "default",
  accessibilityLabel,
}: ListRowProps) {
  const { colors } = useApp();
  const content = (
    <>
      {leadingIcon && leadingBadge ? (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.primarySubtle,
          }}
        >
          <Icon name={leadingIcon} tone="primary" />
        </View>
      ) : leadingIcon ? (
        <Icon name={leadingIcon} tone={tone === "danger" ? "danger" : "text"} />
      ) : null}
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="body" tone={tone === "danger" ? "danger" : "default"}>
          {title}
        </Text>
        {subtitle && (
          <Text role="bodySmall" tone="muted">
            {subtitle}
          </Text>
        )}
      </View>
      {typeof trailing === "string" ? (
        // Capped, so a long word at the end (or large text) never squeezes the title into a few letters.
        <Text
          role={trailingTone === "muted" ? "label" : "labelStrong"}
          tone={
            trailingTone === "strong" ? "default" : trailingTone === "warning" ? "warning" : "muted"
          }
          numeric={trailingTone === "strong"}
          style={{ flexShrink: 1, maxWidth: "35%" }}
        >
          {trailing}
        </Text>
      ) : (
        trailing
      )}
      {chevron && <Icon name="chevron" size="sm" tone="textMuted" />}
    </>
  );
  const style = {
    minHeight: layout.rowMinHeight,
    paddingVertical: layout.rowPaddingY,
    paddingHorizontal: space[4],
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[3],
  };
  return onPress ? (
    <Pressable
      accessibilityRole={chevron ? "link" : "button"}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [style, pressed && { backgroundColor: colors.surfacePressed }]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={style} accessible accessibilityLabel={accessibilityLabel}>
      {content}
    </View>
  );
}

/** Shared row shell of OptionRow, CheckRow and SwitchRow: text left, control at the trailing edge. */
function ChoiceRow({
  title,
  subtitle,
  role,
  state,
  strong,
  onPress,
  children,
}: {
  title: string;
  subtitle?: string;
  role: "radio" | "checkbox" | "switch";
  state: boolean;
  strong?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { colors } = useApp();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked: state, selected: role === "radio" ? state : undefined }}
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      onPress={() => {
        if (role !== "radio" || !state) selectionFeedback();
        onPress();
      }}
      style={({ pressed }) => ({
        minHeight: layout.rowMinHeight,
        paddingVertical: layout.rowPaddingY,
        paddingHorizontal: space[4],
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        backgroundColor: pressed ? colors.surfacePressed : "transparent",
      })}
    >
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role={strong ? "bodyStrong" : "body"}>{title}</Text>
        {subtitle && (
          <Text role="bodySmall" tone="muted">
            {subtitle}
          </Text>
        )}
      </View>
      {children}
    </Pressable>
  );
}

/**
 * A choice row (Figma Selection and code entry › Option row) with its control on the trailing edge: `radio` (default;
 * single choice, the chosen row is stronger) or `checkbox` (multiple choice or an agreement). Put rows in a `Group` or
 * between `Divider`s.
 */
export function OptionRow({
  title,
  subtitle,
  selected,
  onPress,
  variant = "radio",
}: {
  title: string;
  subtitle?: string;
  selected: boolean;
  onPress: () => void;
  variant?: "radio" | "checkbox";
}) {
  return (
    <ChoiceRow
      title={title}
      subtitle={subtitle}
      role={variant}
      state={selected}
      strong={variant === "radio" && selected}
      onPress={onPress}
    >
      {variant === "radio" ? <Radio selected={selected} /> : <Checkbox checked={selected} />}
    </ChoiceRow>
  );
}

/** A multiple-choice or agreement row: `OptionRow` with a checkbox. */
export function CheckRow({
  title,
  subtitle,
  checked,
  onPress,
}: {
  title: string;
  subtitle?: string;
  checked: boolean;
  onPress: () => void;
}) {
  return (
    <OptionRow
      title={title}
      subtitle={subtitle}
      selected={checked}
      onPress={onPress}
      variant="checkbox"
    />
  );
}

/** A setting row with a switch ("text the customer", "open now"): the row toggles it. */
export function SwitchRow({
  title,
  subtitle,
  value,
  onValueChange,
}: {
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <ChoiceRow
      title={title}
      subtitle={subtitle}
      role="switch"
      state={value}
      onPress={() => onValueChange(!value)}
    >
      <Switch value={value} />
    </ChoiceRow>
  );
}
