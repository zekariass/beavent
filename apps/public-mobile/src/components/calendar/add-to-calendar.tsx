import { BottomSheet, Divider, ListRow, apiUrl, useApp } from "@beavent/native";
import { useState, type ReactNode } from "react";
import { Linking, View } from "react-native";

import { calendarFileUrl } from "@/lib/calendar-link";

/**
 * "Add to calendar": the signed calendar file of the API (`calendarPath`; any calendar app opens it) next to the Google
 * Calendar link. Without a file link (older server, or the booking is over) it opens Google Calendar at once. The trigger
 * is the caller's own button or row: `children` gets the function that opens the choice.
 */
export function AddToCalendar({
  google,
  calendarPath,
  children,
}: {
  /** The Google Calendar "new event" address. */
  google: string;
  /** `calendarPath` of the appointment or ticket, relative to the API's address. */
  calendarPath: string | undefined;
  children: (open: () => void) => ReactNode;
}) {
  const { t, language } = useApp();
  const [choosing, setChoosing] = useState(false);
  const go = (url: string) => {
    setChoosing(false);
    void Linking.openURL(url).catch(() => undefined);
  };
  return (
    <>
      {children(() => (calendarPath ? setChoosing(true) : go(google)))}
      {calendarPath ? (
        <BottomSheet
          visible={choosing}
          onClose={() => setChoosing(false)}
          title={t("calendar.add.title")}
          closeLabel={t("booking.close")}
        >
          <View>
            <ListRow
              title={t("calendar.add.file")}
              subtitle={t("calendar.add.file.hint")}
              chevron
              onPress={() => go(calendarFileUrl(apiUrl(""), calendarPath, language))}
            />
            <Divider inset={0} />
            <ListRow title={t("calendar.add.google")} chevron onPress={() => go(google)} />
          </View>
        </BottomSheet>
      ) : null}
    </>
  );
}
