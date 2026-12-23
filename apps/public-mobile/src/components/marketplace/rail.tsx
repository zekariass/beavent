import { layout, space } from "@beavent/ui";
import type { ReactNode } from "react";
import { ScrollView } from "react-native";

/**
 * A horizontal rail (Figma Cards › Rail): scrolls edge to edge — it bleeds through the screen's gutters — and the first
 * card starts on the gutter. Rails need at least three items (DD12).
 */
export function Rail({ children, gap = layout.railGap }: { children: ReactNode; gap?: number }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -layout.gutter }}
      contentContainerStyle={{ paddingHorizontal: layout.gutter, gap, paddingVertical: space[0.5] }}
    >
      {children}
    </ScrollView>
  );
}
