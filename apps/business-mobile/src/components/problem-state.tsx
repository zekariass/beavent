import { Button, Icon, Text } from "@beavent/native";
import { space } from "@beavent/ui";
import { View } from "react-native";

/**
 * A screen that could not load (BST5): what happened and that nothing is lost, one primary way to retry, an optional
 * quieter second way (the saved view), and a caption (when it was last updated). No illustration (COMPONENT_GUIDELINES
 * §8.3): the warning icon is the only mark, and the title says it too.
 */
export function ProblemState({
  title,
  body,
  retryLabel,
  onRetry,
  alt,
  caption,
}: {
  title: string;
  body: string;
  retryLabel: string;
  onRetry: () => void;
  alt?: { label: string; onPress: () => void };
  caption?: string | undefined;
}) {
  return (
    <View accessibilityRole="alert" style={{ gap: space[3], alignItems: "flex-start" }}>
      <Icon name="warning" size="lg" tone="danger" />
      <Text role="title2">{title}</Text>
      <Text role="body" tone="muted">
        {body}
      </Text>
      <View style={{ gap: space[2], alignItems: "flex-start", marginTop: space[1] }}>
        <Button label={retryLabel} onPress={onRetry} />
        {alt ? <Button variant="tertiary" flush label={alt.label} onPress={alt.onPress} /> : null}
      </View>
      {caption ? (
        <Text role="caption" tone="subtle">
          {caption}
        </Text>
      ) : null}
    </View>
  );
}
