import { Button, Chip, EmptyState, Icon, SkeletonRows, Text, useApp } from "@beavent/native";
import { borderWidth, color, layout, radius, size, space } from "@beavent/ui";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Linking, Pressable, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ResultPanel } from "@/components/door/result-panel";
import { failureCopy, outcomeCopy, type ResultCopy } from "@/components/door/result-copy";
import { ConnectionLine, DoorNotices, OfflineList } from "@/components/door/status";
import { useDoor, useDoorEngine } from "@/door/provider";
import { whenOf } from "@/lib/when";

/** The same code is not read again for this long, so a ticket held still in front of the camera counts once. */
const SAME_CODE_MS = 3_000;
/** The viewfinder guide stays white on the camera picture in both themes. */
const GUIDE = color.light.background;
/** The camera picture is dark in both themes, so the text over it is `onGradient` (white) on this dim band. */
const DARK = color.dark.background;
const SCRIM = color.dark.scrim;

/**
 * The scanner (B-3, a flow, so it covers the tab bar: DD3): the camera with a square guide, the connection state, and
 * the result panel over the lower half. Real QR reading needs a device camera; see docs/10 and the plan for what is
 * verified.
 */
export default function ScanScreen() {
  const { t, colors, language, display } = useApp();
  const router = useRouter();
  const engine = useDoorEngine();
  const door = useDoor();
  const [permission, requestPermission] = useCameraPermissions();
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [shown, setShown] = useState<ResultCopy | null>(null);
  const [cameraFailed, setCameraFailed] = useState(false);
  const last = useRef({ text: "", at: 0 });
  const working = useRef(false);
  const { width } = useWindowDimensions();
  const guide = Math.min(width - layout.gutter * 4, 280);
  // Under the title: the gate this phone works and when the date starts, in the zone of the date's place (BZ3).
  const startTime = door.occurrence
    ? whenOf(door.occurrence.startsAt, display, door.occurrence.timezone).time
    : null;
  const startsAt = startTime ? `${startTime.primary} (${startTime.secondary})` : null;
  const where = [door.device?.gateName, startsAt].filter(Boolean).join(" · ");

  const onCode = useCallback(
    ({ data }: BarcodeScanningResult) => {
      const now = Date.now();
      if (working.current || (data === last.current.text && now - last.current.at < SAME_CODE_MS))
        return;
      working.current = true;
      last.current = { text: data, at: now };
      void engine
        .scan({ qr: data, direction })
        .then((attempt) =>
          setShown(
            attempt.ok
              ? outcomeCopy(attempt.outcome, { t, language, display, occurrence: door.occurrence })
              : failureCopy(attempt.failure, t),
          ),
        )
        .finally(() => {
          working.current = false;
        });
    },
    [engine, direction, t, language, display, door.occurrence],
  );

  const next = useCallback(() => {
    last.current = { ...last.current, at: Date.now() };
    setShown(null);
  }, []);

  // Without the camera the way in is the lookup, so it is offered in words of its own (BST4).
  const byHand = (permissionState: boolean) => (
    <Button
      variant={permissionState ? "tertiary" : "secondary"}
      size="lg"
      block
      label={t(permissionState ? "door.camera.byName" : "door.scan.byHand")}
      onPress={() => router.replace("/door/lookup")}
    />
  );

  const live = permission?.granted === true;
  const ink = live ? ("onGradient" as const) : ("default" as const);

  return (
    <View style={{ flex: 1, backgroundColor: live ? DARK : colors.background }}>
      {live ? (
        <View
          style={{ ...absoluteFill, backgroundColor: DARK }}
          accessibilityLabel={t("door.scan.hint")}
        >
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={shown ? undefined : onCode}
            onMountError={() => setCameraFailed(true)}
          />
        </View>
      ) : null}
      <SafeAreaView style={{ flex: 1 }}>
        <View
          style={{
            gap: space[1],
            paddingHorizontal: layout.gutter,
            paddingVertical: space[2],
            backgroundColor: live ? SCRIM : "transparent",
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("door.scan.close")}
              onPress={() => router.back()}
              hitSlop={space[2]}
              style={{
                width: size.touchTarget,
                height: size.touchTarget,
                alignItems: "center",
                justifyContent: "center",
                marginStart: -space[3],
              }}
            >
              <Icon name="close" size="lg" tone={live ? "onGradient" : "text"} />
            </Pressable>
            <Text role="title2" tone={ink} accessibilityRole="header" lines={1} style={{ flex: 1 }}>
              {t("door.scan.scanning")}
            </Text>
            {live && door.occurrence?.allowReentry ? (
              <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: space[2] }}>
                <Chip
                  label={t("door.scan.in")}
                  selected={direction === "IN"}
                  onPress={() => setDirection("IN")}
                />
                <Chip
                  label={t("door.scan.out")}
                  selected={direction === "OUT"}
                  onPress={() => setDirection("OUT")}
                />
              </View>
            ) : null}
          </View>
          <Text role="label" tone={ink} numeric lines={1}>
            {[door.event?.title, where].filter(Boolean).join(" · ")}
          </Text>
          <ConnectionLine onDark={live} />
        </View>

        <View style={{ paddingHorizontal: layout.gutter, paddingTop: space[3], gap: space[3] }}>
          <OfflineList />
          <DoorNotices withConflicts={false} />
        </View>

        {permission === null ? (
          <View style={{ padding: layout.gutter }}>
            <SkeletonRows count={2} />
          </View>
        ) : !permission.granted ? (
          <View style={{ flex: 1, padding: layout.gutter, gap: layout.sectionGap }}>
            {permission.canAskAgain ? (
              <EmptyState
                icon="camera"
                title={t("door.camera.ask.title")}
                body={t("door.camera.ask.body")}
                action={{
                  label: t("door.camera.ask.action"),
                  onPress: () => void requestPermission(),
                  variant: "primary",
                }}
              />
            ) : (
              <EmptyState
                icon="camera"
                title={t("door.camera.blocked.title")}
                body={t("door.camera.blocked.body")}
                action={{
                  label: t("door.camera.blocked.action"),
                  onPress: () => void Linking.openSettings(),
                  variant: "primary",
                }}
              />
            )}
            {byHand(true)}
          </View>
        ) : (
          <>
            <View
              pointerEvents="none"
              style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space[4] }}
            >
              <View
                style={{
                  width: guide,
                  height: guide,
                  borderRadius: radius.xl,
                  borderWidth: borderWidth.focus,
                  borderColor: GUIDE,
                }}
              />
              <Text role="body" tone="onGradient" style={{ textAlign: "center" }}>
                {t("door.scan.hint")}
              </Text>
              {cameraFailed ? <EmptyState title={t("door.camera.error")} /> : null}
            </View>
            <View style={{ padding: layout.gutter, alignItems: "center" }}>
              <Pressable
                accessibilityRole="link"
                onPress={() => router.replace("/door/lookup")}
                hitSlop={space[3]}
                style={{ minHeight: size.touchTarget, justifyContent: "center" }}
              >
                <Text
                  role="bodyStrong"
                  tone="onGradient"
                  style={{ textDecorationLine: "underline" }}
                >
                  {t("door.scan.byHand")}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </SafeAreaView>
      {shown ? <ResultPanel copy={shown} nextLabel={t("door.scan.next")} onNext={next} /> : null}
    </View>
  );
}

const absoluteFill = { position: "absolute", top: 0, bottom: 0, start: 0, end: 0 } as const;
