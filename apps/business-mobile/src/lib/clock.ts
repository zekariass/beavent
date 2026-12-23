import {
  formatEthiopianTime,
  formatStandardTime,
  toEthiopianTime,
  zoned,
  type DisplayPreferences,
  type DualText,
} from "@beavent/calendar";

/**
 * Time of an instant for staff tools: the 24-hour international clock ("14:30", owner decision Q7, doc 06 §2.1) and the
 * Ethiopian reading alongside ("ቀን 8:30"), the person's own convention first. `formatDualTime` in `@beavent/calendar`
 * is the 12-hour variant for the public apps and the web.
 */
export function staffDualTime(
  instant: Date | string | number,
  preferences: DisplayPreferences,
): DualText {
  const local = zoned(instant, preferences.timeZone);
  const ethiopian = formatEthiopianTime(
    toEthiopianTime(local.hour, local.minute),
    preferences.language,
  );
  const standard = formatStandardTime(local.hour, local.minute);
  return preferences.timeConvention === "ETHIOPIAN"
    ? { primary: ethiopian, secondary: standard }
    : { primary: standard, secondary: ethiopian };
}
