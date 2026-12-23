import { StickyActionBar } from "@beavent/native";

/**
 * Space a screen leaves under its content for the bar. The bar is a footer in the screen's column now (it no longer
 * floats over the content), so none is needed; kept so callers need not change.
 */
export const ACTION_BAR_SPACE = 0;

/**
 * The bar at the foot of a flow step (Figma Sticky action bar): what the choice is on the left (the chosen time, the
 * price), the one primary action on the right. Shared by booking and rescheduling. Put it after the screen in a
 * `flex: 1` column.
 */
export function ActionBar({
  title,
  caption,
  label,
  disabled,
  loading,
  onPress,
}: {
  title: string;
  caption: string;
  label: string;
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
}) {
  return (
    <StickyActionBar
      price={title || undefined}
      summary={caption}
      label={label}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
    />
  );
}
