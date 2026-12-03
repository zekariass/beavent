// Raises the screen brightness while a ticket pass is open (a camera reads a bright screen faster) and puts it back after.
// expo-brightness needs no permission for this: it changes the app's own window, not the system setting (the
// WRITE_SETTINGS plugin is for `setSystemBrightnessAsync`, which this never calls). Every failure is silent: a phone
// that refuses just keeps its brightness, and the pass tells the person to turn it up themselves.
import * as Brightness from "expo-brightness";
import { Platform } from "react-native";

/** Brightens the screen and returns the function that restores it. Safe to call on any platform. */
export async function brighten(): Promise<() => Promise<void>> {
  if (Platform.OS === "web") return async () => undefined;
  let before: number | null = null;
  try {
    before = await Brightness.getBrightnessAsync();
    await Brightness.setBrightnessAsync(1);
  } catch {
    return async () => undefined;
  }
  return async () => {
    try {
      // Android: go back to following the system value. iOS: set the value it had.
      if (Platform.OS === "android") await Brightness.restoreSystemBrightnessAsync();
      else if (before !== null) await Brightness.setBrightnessAsync(before);
    } catch {
      // Nothing to do: iOS also resets it when the screen locks.
    }
  };
}
