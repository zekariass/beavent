import { Button, Section, Text, useApp } from "@beavent/native";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { disablePush, enablePush, pushProblem, pushState, type PushState } from "@/lib/push";

/**
 * Notifications on this phone, on the More screen: what this phone does now and the one button that changes it. The
 * phone's own permission question only appears after the person taps "Turn on". Shows what is missing (the build, the
 * EAS project) only in development; in a real build "not available" is all a person needs.
 */
export function PushSection() {
  const { api, t, language, signedIn } = useApp();
  const [phone, setPhone] = useState<PushState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    void pushState().then((state) => {
      setPhone(state);
      if (state === "unsupported" && __DEV__) void pushProblem().then(setProblem);
    });
  }, [signedIn]);
  if (!signedIn || phone === null) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setPhone(await pushState());
    setBusy(false);
  };
  const text =
    phone === "on"
      ? t("notifications.phone.on")
      : phone === "denied"
        ? t("notifications.phone.denied")
        : phone === "unsupported"
          ? problem === "web"
            ? t("notifications.phone.unavailable.web")
            : problem === "native-module"
              ? t("notifications.phone.unavailable.native")
              : problem === "simulator"
                ? t("notifications.phone.unavailable.simulator")
                : problem === "project-id"
                  ? t("notifications.phone.unavailable.project")
                  : t("notifications.phone.unavailable")
          : t("notifications.phone.promptBusiness");
  return (
    <Section title={t("notifications.title")}>
      <Text>{text}</Text>
      <View style={{ flexDirection: "row" }}>
        {phone === "off" ? (
          <Button
            variant="secondary"
            label={t("notifications.phone.turnOn")}
            loading={busy}
            onPress={() => void run(() => enablePush(api, language, t))}
          />
        ) : phone === "on" ? (
          <Button
            variant="secondary"
            label={t("notifications.phone.turnOff")}
            loading={busy}
            onPress={() => void run(() => disablePush(api))}
          />
        ) : phone === "denied" ? (
          <Button
            variant="secondary"
            label={t("notifications.phone.openSettings")}
            onPress={() => void Linking.openSettings()}
          />
        ) : null}
      </View>
    </Section>
  );
}
