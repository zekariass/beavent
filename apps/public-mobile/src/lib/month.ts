// The month named above the booking day strip, in both calendars.
import { ETHIOPIAN_MONTHS, gregorianToEthiopian, type CalendarLanguage } from "@beavent/calendar";

const split = (date: string): [number, number, number] =>
  date.split("-").map(Number) as [number, number, number];

/**
 * "December 2026" and "ታኅሣሥ 2019" for a day, the reader's calendar first (DD7). The Ethiopian month is the one the day
 * falls in, so a month that spans two of them names the one the day is in.
 */
export function monthTitle(
  date: string,
  language: CalendarLanguage,
  ethiopianFirst: boolean,
): { primary: string; secondary: string } {
  const [y, m, d] = split(date);
  const eth = gregorianToEthiopian({ year: y, month: m, day: d });
  const gregorian = (locale: string) =>
    new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(
      Date.UTC(y, m - 1, 1),
    );
  let greg: string;
  try {
    greg = gregorian(language);
  } catch {
    greg = gregorian("en");
  }
  const ethiopian = `${ETHIOPIAN_MONTHS[language][eth.month - 1]} ${eth.year}`;
  return ethiopianFirst
    ? { primary: ethiopian, secondary: greg }
    : { primary: greg, secondary: ethiopian };
}
