import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

import type { ResultTone } from "@/components/door/result-copy";

/** A buzz that says how the scan went without looking: success, warning or error (MOBILE_UI_GUIDELINES.md §10). */
export function resultFeedback(tone: ResultTone): void {
  if (Platform.OS === "web") return;
  const type =
    tone === "success"
      ? Haptics.NotificationFeedbackType.Success
      : tone === "danger"
        ? Haptics.NotificationFeedbackType.Error
        : Haptics.NotificationFeedbackType.Warning;
  void Haptics.notificationAsync(type).catch(() => undefined);
}
