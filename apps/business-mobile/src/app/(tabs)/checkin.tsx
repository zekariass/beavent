import { Screen, ScreenTitle, SkeletonRows, useApp } from "@beavent/native";

import { DoorHome } from "@/components/door/home";
import { Pairing } from "@/components/door/pairing";
import { useDoor } from "@/door/provider";

/**
 * Check-in (B-3, EVENTS_MARKETPLACE_DESIGN.md §9.2): a phone that is not paired asks for the pairing code; a paired one
 * shows what it works on, its connection and counters, and opens the scanner or the lookup. The phone is the device: it
 * works signed out, with the credential the pairing gave it.
 */
export default function CheckInScreen() {
  const { t } = useApp();
  const door = useDoor();
  return (
    <Screen inTabs>
      {door.phase === "starting" ? (
        <>
          <ScreenTitle>{t("door.tab")}</ScreenTitle>
          <SkeletonRows count={3} />
        </>
      ) : door.phase === "unpaired" ? (
        <>
          <ScreenTitle>{t("door.tab")}</ScreenTitle>
          <Pairing />
        </>
      ) : (
        <DoorHome />
      )}
    </Screen>
  );
}
