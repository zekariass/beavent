import { Banner, BottomSheet, Divider, ListRow, apiUrl, useApp } from "@beavent/native";
import { useState, type ReactNode } from "react";
import { Linking, View } from "react-native";

import type { CalendarEvent } from "@/lib/calendar-event";
import { calendarFileUrl, calendarUrl } from "@/lib/calendar-link";
import { showNativeCalendar } from "@/lib/native-calendar";

/**
 * "Add to calendar". On iOS and Android it opens the phone's own add-event screen with the event filled in (title, times,
 * place, the reference and a link back); the person saves it there. Where that is not possible (the web, a build without
 * the module, or iOS 16 and the person said no to the calendar question) it offers the signed calendar file of the API
 * (`calendarPath`; any calendar app opens it) next to the Google Calendar link, or opens Google Calendar at once without
 * a file link (older server, or the booking is over). The trigger is the caller's own button or row: `children` gets the
 * function that starts it.
 */
export function AddToCalendar({
  event,
  calendarPath,
  children,
}: {
  event: CalendarEvent;
  /** `calendarPath` of the appointment or ticket, relative to the API's address. */
  calendarPath: string | undefined;
  children: (open: () => void) => ReactNode;
}) {
  const { t, language } = useApp();
  const [choosing, setChoosing] = useState(false);
  const [declined, setDeclined] = useState(false);
  const google = calendarUrl(event);
  const go = (url: string) => {
    setChoosing(false);
    void Linking.openURL(url).catch(() => undefined);
  };
  const open = async () => {
    const result = await showNativeCalendar(event);
    if (result === "shown" || result === "busy") return;
    if (result === "declined" || result === "declined-first") {
      setDeclined(result === "declined-first");
      setChoosing(true);
    } else if (calendarPath) {
      setDeclined(false);
      setChoosing(true);
    } else go(google);
  };
  return (
    <>
      {children(() => void open())}
      <BottomSheet
        visible={choosing}
        onClose={() => setChoosing(false)}
        title={t("calendar.add.title")}
        closeLabel={t("booking.close")}
      >
        <View>
          {declined ? (
            <>
              <Banner tone="info">{t("calendar.add.declined")}</Banner>
              <ListRow
                title={t("calendar.add.openSettings")}
                chevron
                onPress={() => void Linking.openSettings().catch(() => undefined)}
              />
              <Divider inset={0} />
            </>
          ) : null}
          {calendarPath ? (
            <>
              <ListRow
                title={t("calendar.add.file")}
                subtitle={t("calendar.add.file.hint")}
                chevron
                onPress={() => go(calendarFileUrl(apiUrl(""), calendarPath, language))}
              />
              <Divider inset={0} />
            </>
          ) : null}
          <ListRow title={t("calendar.add.google")} chevron onPress={() => go(google)} />
        </View>
      </BottomSheet>
    </>
  );
}
