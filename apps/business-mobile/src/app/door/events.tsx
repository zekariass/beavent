import { Screen, SignInPanel, useApp } from "@beavent/native";
import { Stack } from "expo-router";

import { MyDoorEvents } from "@/components/door/my-events";

/**
 * The events the signed-in person may run the door for (by business role or assignment), reached from More; the paired
 * phone's Check-in tab shows the same list while it is not paired.
 */
export default function DoorEventsScreen() {
  const { t, signedIn } = useApp();
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("door.mine.title") }} />
      {signedIn === false ? <SignInPanel /> : <MyDoorEvents titled={false} />}
    </Screen>
  );
}
