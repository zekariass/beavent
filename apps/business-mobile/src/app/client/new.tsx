import { parsePhone, problemMessage } from "@beavent/i18n";
import {
  ActionBar,
  Banner,
  Screen,
  ScreenScroll,
  SignInPanel,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";

import { useWorkspace } from "@/hooks/use-workspace";

/**
 * Add a client by hand (P-13): a name is all that is needed; the phone is read by the same parser as everywhere (09…,
 * 07…, +251…), the email and a note are optional. On success the new client's page opens. Needs `customers.manage`
 * (and `customers.contact_details` for the phone and email: the server refuses them otherwise and says so).
 */
export default function NewClientScreen() {
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const toast = useToast();
  const workspace = useWorkspace();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const save = async () => {
    if (workspace.state !== "ready") return;
    setError(null);
    const typedName = name.trim();
    const typedPhone = phone.trim() ? parsePhone(phone) : null;
    setNameError(typedName ? null : t("business-app-gaps.clients.nameNeeded"));
    setPhoneError(typedPhone && !typedPhone.ok ? t("phone.invalid") : null);
    if (!typedName || (typedPhone && !typedPhone.ok)) return;
    setBusy(true);
    try {
      const { data, error: problem } = await api.POST("/v1/orgs/{orgId}/customers", {
        params: { path: { orgId: workspace.orgId } },
        body: {
          name: typedName,
          phone: typedPhone?.ok ? typedPhone.e164 : null,
          email: email.trim() || null,
          note: note.trim() || null,
        },
      });
      if (data) {
        toast.show(t("business-app-gaps.clients.added"));
        router.replace(`/client/${data.id}`);
      } else setError(problemMessage(problem, t, { language }));
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title: t("portal.clients.newTitle") }} />
      {signedIn === false ? (
        <SignInPanel />
      ) : (
        <>
          <ScreenScroll top>
            <TextField
              label={t("portal.clients.name")}
              value={name}
              onChangeText={setName}
              error={nameError}
              autoComplete="name"
              autoCapitalize="words"
              returnKeyType="next"
            />
            <TextField
              label={t("portal.clients.phone")}
              prefix="+251"
              value={phone}
              onChangeText={setPhone}
              error={phoneError}
              keyboardType="phone-pad"
              autoComplete="tel"
            />
            <TextField
              label={t("portal.clients.emailOptional")}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
            <TextField
              label={t("portal.clients.noteOptional")}
              value={note}
              onChangeText={setNote}
              multiline
            />
            {error ? <Banner tone="danger">{error}</Banner> : null}
          </ScreenScroll>
          <ActionBar
            primary={{
              label: t("portal.clients.add"),
              onPress: () => void save(),
              loading: busy,
              disabled: workspace.state !== "ready",
            }}
          />
        </>
      )}
    </Screen>
  );
}
