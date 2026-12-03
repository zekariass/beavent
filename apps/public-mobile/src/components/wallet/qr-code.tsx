import { color, radius, space } from "@beavent/ui";
import { useMemo } from "react";
import { useWindowDimensions, View } from "react-native";

import { moduleSize, qrMatrix, qrRuns, QUIET_ZONE } from "@/wallet/qr.ts";

/** Most the QR box (code and quiet zone) takes of the screen, in dp. */
const MAX_BOX = 360;

/**
 * The ticket's QR code, drawn from its text with Views: one per run of dark modules, so a code is a few hundred Views
 * and no native module. The panel is the fixed light surface of the design system's ticket pass, in both themes: a
 * camera reads dark modules on a light ground. Positions use `left`, never `start`, and the direction is pinned: a
 * code must never be mirrored in a right-to-left layout. The Views are hidden from screen readers; the box carries the
 * translated label.
 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { width } = useWindowDimensions();
  const matrix = useMemo(() => qrMatrix(text), [text]);
  const rows = useMemo(() => qrRuns(matrix), [matrix]);
  // Screen gutters and the panel's own padding on both sides.
  const available = Math.min(width - 2 * space[4] - 2 * space[4], MAX_BOX);
  const cell = moduleSize(available, matrix.size);
  const box = cell * (matrix.size + 2 * QUIET_ZONE);
  const ink = color.light.text;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{
        width: box,
        height: box,
        backgroundColor: color.light.background,
        borderRadius: radius.md,
        direction: "ltr",
        overflow: "hidden",
      }}
    >
      <View
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={{ marginLeft: cell * QUIET_ZONE, marginTop: cell * QUIET_ZONE }}
      >
        {rows.map((runs, y) => (
          <View key={y} style={{ height: cell, width: matrix.size * cell }}>
            {runs.map(([start, length]) => (
              <View
                key={start}
                style={{
                  position: "absolute",
                  left: start * cell,
                  width: length * cell,
                  height: cell,
                  backgroundColor: ink,
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}
