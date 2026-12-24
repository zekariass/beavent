import { Banner, Button, Section, Text, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

import { useDoor, useDoorEngine } from "@/door/provider";

/** `7kq29fxd` → `7KQ2-9FXD` while typing. */
const formatCode = (text: string) => {
  const clean = text
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
};

/** This phone is not a door scanner yet (or was removed): type the pairing code the event manager made. */
export function Pairing() {
  const { t } = useApp();
  const engine = useDoorEngine();
  const door = useDoor();
  const [code, setCode] = useState("");
  const [gate, setGate] = useState("");
  const [staff, setStaff] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState(false);

  async function pair() {
    if (code.replace("-", "").length < 8) {
      setError(t("door.pair.error.empty"));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await engine.pair(code, gate, staff);
    setBusy(false);
    if (!result.ok)
      setError(
        t(
          result.error === "invalid"
            ? "door.pair.error.invalid"
            : result.error === "rateLimited"
              ? "door.pair.error.limit"
              : result.error === "network"
                ? "door.pair.error.offline"
                : "door.pair.error.server",
        ),
      );
  }

  return (
    <>
      {door.endedBecause ? (
        <View style={{ gap: space[3] }}>
          <Banner tone="warning">
            {door.endedBecause === "revoked" ? t("door.ended.revoked") : t("door.ended.expired")}
          </Banner>
          {door.waiting > 0 && (
            <Banner tone="info">{t("door.ended.waiting", { count: door.waiting })}</Banner>
          )}
          <Button
            flush
            variant="tertiary"
            label={t("door.ended.dismiss")}
            onPress={() => engine.dismissEnded()}
          />
        </View>
      ) : null}
      <Section title={t("door.pair.title")}>
        <Text role="body" tone="muted">
          {t("door.pair.body")}
        </Text>
        <TextField
          label={t("door.pair.code")}
          helper={t("door.pair.codeHelp")}
          error={error}
          value={code}
          onChangeText={(text) => {
            setCode(formatCode(text));
            setError(null);
          }}
          placeholder="XXXX-XXXX"
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          maxLength={9}
          returnKeyType="go"
          onSubmitEditing={() => void pair()}
        />
        <TextField
          label={t("door.pair.gate")}
          helper={t("door.pair.gateHelp")}
          value={gate}
          onChangeText={setGate}
          maxLength={40}
          returnKeyType="go"
          onSubmitEditing={() => void pair()}
        />
        <TextField
          label={t("door.pair.staff")}
          helper={t("door.pair.staffHelp")}
          value={staff}
          onChangeText={setStaff}
          maxLength={60}
          returnKeyType="go"
          onSubmitEditing={() => void pair()}
        />
        <Button
          label={t("door.pair.submit")}
          size="lg"
          block
          loading={busy}
          onPress={() => void pair()}
        />
        <View style={{ gap: space[2], alignItems: "flex-start" }}>
          <Button
            flush
            variant="tertiary"
            label={t("door.pair.where.title")}
            onPress={() => setWhere((open) => !open)}
          />
          {where
            ? ([1, 2, 3] as const).map((n) => (
                <Text key={n} role="bodySmall" tone="muted">
                  {`${n}. ${t(`door.pair.where.${n}`)}`}
                </Text>
              ))
            : null}
        </View>
      </Section>
    </>
  );
}
