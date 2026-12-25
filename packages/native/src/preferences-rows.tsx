import { LANGUAGE_NAMES } from "@beavent/i18n";
import { useState } from "react";

import { useApp, type Appearance } from "./app-context";
import { SERVED_LANGUAGES } from "./served-languages";
import { BottomSheet } from "./ui/sheet";
import { OptionRow } from "./ui/list-row";
import { Section } from "./ui/screen";
import { Bleed, Row, Rows } from "./ui/rows";

/**
 * Display preferences of More (Figma B-MO-01): language and time convention as choices on the page, calendar and
 * appearance as rows that show their value and open a short list. Changes apply app-wide and persist (`useApp`).
 */
export function PreferencesRows() {
  const app = useApp();
  const { t, display } = app;
  const [sheet, setSheet] = useState<"calendar" | "appearance" | null>(null);
  const appearances: { value: Appearance; label: string }[] = [
    { value: "system", label: t("account.appearance.system") },
    { value: "light", label: t("account.appearance.light") },
    { value: "dark", label: t("account.appearance.dark") },
  ];
  const calendars = [
    { value: "ETHIOPIAN", label: t("calendar.ethiopian") },
    { value: "GREGORIAN", label: t("calendar.gregorian") },
  ] as const;
  return (
    <>
      <Section title={t("language.label")}>
        <Rows>
          {SERVED_LANGUAGES.map((language) => (
            <Bleed key={language}>
              <OptionRow
                title={LANGUAGE_NAMES[language]}
                selected={app.language === language}
                onPress={() => app.setLanguage(language)}
              />
            </Bleed>
          ))}
        </Rows>
      </Section>

      <Section title={t("account.time")}>
        <Rows>
          <Bleed>
            <OptionRow
              title={t("time.ethiopian")}
              selected={display.timeConvention === "ETHIOPIAN"}
              onPress={() => app.setTimeConvention("ETHIOPIAN")}
            />
          </Bleed>
          <Bleed>
            <OptionRow
              title={t("time.standard")}
              selected={display.timeConvention === "STANDARD"}
              onPress={() => app.setTimeConvention("STANDARD")}
            />
          </Bleed>
        </Rows>
      </Section>

      <Rows>
        <Row
          title={t("account.calendar")}
          trailing={calendars.find((c) => c.value === display.calendar)?.label ?? ""}
          chevron
          onPress={() => setSheet("calendar")}
        />
        <Row
          title={t("account.appearance")}
          trailing={appearances.find((a) => a.value === app.appearance)?.label ?? ""}
          chevron
          onPress={() => setSheet("appearance")}
        />
      </Rows>

      <BottomSheet
        visible={sheet === "calendar"}
        onClose={() => setSheet(null)}
        title={t("account.calendar")}
        closeLabel={t("booking.close")}
      >
        {calendars.map((c) => (
          <OptionRow
            key={c.value}
            title={c.label}
            selected={display.calendar === c.value}
            onPress={() => {
              app.setCalendar(c.value);
              setSheet(null);
            }}
          />
        ))}
      </BottomSheet>
      <BottomSheet
        visible={sheet === "appearance"}
        onClose={() => setSheet(null)}
        title={t("account.appearance")}
        closeLabel={t("booking.close")}
      >
        {appearances.map((a) => (
          <OptionRow
            key={a.value}
            title={a.label}
            selected={app.appearance === a.value}
            onPress={() => {
              app.setAppearance(a.value);
              setSheet(null);
            }}
          />
        ))}
      </BottomSheet>
    </>
  );
}
