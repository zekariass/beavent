import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Chip,
  Divider,
  Screen,
  Section,
  Skeleton,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { calendarLanguage } from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { ProblemState } from "@/components/problem-state";
import { useRange } from "@/components/visit";
import { useWorkspace } from "@/hooks/use-workspace";

type Client = Schemas["Client"];
const ALERTS = new Set(["ALERT", "ALLERGY", "MEDICAL"]);
const KINDS = ["GENERAL", "ALLERGY", "ALERT", "PREFERENCE"] as const;

/**
 * A client, from a visit (Business app "Customers"): alerts and allergies first (warning banner), contact, upcoming
 * and past visits, notes (the team adds one here), tags.
 */
export default function ClientScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, t, language } = useApp();
  const workspace = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const [openedAt] = useState(() => Date.now());
  const [client, setClient] = useState<Client | "error" | "offline" | null>(null);

  useEffect(() => {
    if (workspace.state !== "ready") return;
    let cancelled = false;
    api
      .GET("/v1/orgs/{orgId}/customers/{customerId}", {
        params: { path: { orgId: workspace.orgId, customerId: id! } },
      })
      .then(({ data }) => !cancelled && setClient(data ?? "error"))
      .catch(() => !cancelled && setClient("offline"));
    return () => {
      cancelled = true;
    };
  }, [api, workspace, id, attempt]);

  if (client === "error" || client === "offline")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <ProblemState
          title={t("error.generic")}
          body={client === "offline" ? t("error.offline") : t("mobile.client.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => {
            setClient(null);
            setAttempt((n) => n + 1);
          }}
        />
      </Screen>
    );
  if (!client || workspace.state !== "ready")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <ClientSkeleton />
      </Screen>
    );

  const zone = workspace.location.timezone;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), zone);
  const alerts = client.notes.filter((n) => ALERTS.has(n.kind));
  const stats = [
    client.stats.noShows ? t("portal.clients.noShows", { count: client.stats.noShows }) : null,
    client.stats.cancellations
      ? t("portal.clients.cancellations", { count: client.stats.cancellations })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: client.name }} />
      <View style={{ gap: space[1] }}>
        <Text role="title1" accessibilityRole="header">
          {client.name}
        </Text>
        {client.phone ? (
          <Text role="body" tone="muted" numeric>
            {client.phone}
          </Text>
        ) : null}
        {client.tags.length > 0 ? (
          <Text role="caption" tone="muted">
            {client.tags.join(language === "am" ? "፣ " : ", ")}
          </Text>
        ) : null}
        {client.blocked ? <Text role="body">{t("portal.clients.blockedBanner")}</Text> : null}
      </View>
      {alerts.length > 0 ? (
        <Banner tone="warning">
          {alerts.map((a) => `${t(`portal.clients.note.${a.kind}`)}: ${a.body}`).join("\n")}
        </Banner>
      ) : null}
      <View style={{ gap: space[3] }}>
        <View style={{ flexDirection: "row", gap: space[4] }}>
          <Stat value={String(client.stats.visits)} label={t("mobile.client.visitsLabel")} />
          <Stat
            value={
              client.lastVisitAt
                ? formatDualDate(client.lastVisitAt, prefs).primary
                : t("mobile.client.never")
            }
            label={t("mobile.client.lastVisit")}
          />
        </View>
        {stats ? (
          <Text role="caption" tone="muted">
            {stats}
          </Text>
        ) : null}
        <Text role="caption" tone="muted">
          {t("portal.clients.since", {
            date: formatDualDate(client.firstSeenAt, prefs).primary,
          })}
        </Text>
      </View>
      {client.phone ? (
        <View style={{ alignSelf: "flex-start" }}>
          <Button
            variant="secondary"
            label={t("mobile.client.call")}
            accessibilityLabel={`${t("venue.call")} ${client.phone}`}
            onPress={() => Linking.openURL(`tel:${client.phone}`)}
          />
        </View>
      ) : null}

      <Section title={t("portal.clients.upcoming")}>
        <Visits visits={client.upcoming} empty={t("portal.clients.noUpcoming")} />
      </Section>

      <Section title={t("portal.clients.notes")}>
        {client.notes.length === 0 ? (
          <Text role="body" tone="muted">
            {t("portal.clients.noNotes")}
          </Text>
        ) : (
          <View>
            {client.notes.map((n, i) => (
              <View key={n.id}>
                {i > 0 ? <Divider inset={0} /> : null}
                <View style={{ paddingVertical: space[3], gap: space[1] }}>
                  <Text role="caption" tone="muted">
                    {[
                      n.kind === "GENERAL" ? null : t(`portal.clients.note.${n.kind}`),
                      formatDualDate(n.createdAt, prefs).primary,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <Text role="body">{n.body}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
        {client.you.edit ? (
          <NoteForm
            orgId={workspace.orgId}
            customerId={client.id}
            onAdded={() => setAttempt((n) => n + 1)}
          />
        ) : null}
      </Section>

      <Section title={t("portal.clients.past")}>
        <Visits visits={client.past} empty={t("portal.clients.noPast")} />
      </Section>

      <Section title={t("portal.clients.forms")}>
        {client.forms.length === 0 ? (
          <Text role="body" tone="muted">
            {t("portal.clients.noForms")}
          </Text>
        ) : (
          <View>
            {client.forms.map((f, i) => (
              <View key={f.id}>
                {i > 0 ? <Divider inset={0} /> : null}
                <View style={{ paddingVertical: space[3], gap: space[1] }}>
                  <Text role="body">
                    {f.title[language] ?? f.title.en ?? Object.values(f.title)[0] ?? ""}
                  </Text>
                  <Text role="caption" tone="muted">
                    {t("mobile.client.answered", {
                      date: formatDualDate(f.submittedAt, prefs).primary,
                    })}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </Section>

      <Section title={t("portal.clients.patchTests")}>
        {client.patchTests.length === 0 ? (
          <Text role="body" tone="muted">
            {t("portal.clients.noPatchTests")}
          </Text>
        ) : (
          <View>
            {client.patchTests.map((p, i) => {
              const expired = !!p.validUntil && Date.parse(p.validUntil) < openedAt;
              return (
                <View key={p.id}>
                  {i > 0 ? <Divider inset={0} /> : null}
                  <View style={{ paddingVertical: space[3], gap: space[1] }}>
                    <Text role="body">
                      {p.serviceName[language] ??
                        p.serviceName.en ??
                        Object.values(p.serviceName)[0] ??
                        ""}
                    </Text>
                    <Text role="caption" tone="muted">
                      {[
                        t(`portal.clients.patch.${p.result}`),
                        formatDualDate(p.performedAt, prefs).primary,
                        p.validUntil
                          ? expired
                            ? t("portal.clients.patch.expired")
                            : t("portal.clients.patch.validUntil", {
                                date: formatDualDate(p.validUntil, prefs).primary,
                              })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </Section>
    </Screen>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: space[1] }}>
      <Text role="title2" numeric>
        {value}
      </Text>
      <Text role="caption" tone="muted">
        {label}
      </Text>
    </View>
  );
}

/** The client while it loads: the name, the figures, then rows. */
function ClientSkeleton() {
  return (
    <View accessibilityLabel="…" accessibilityRole="progressbar" style={{ gap: layout.sectionGap }}>
      <View style={{ gap: space[2] }}>
        <Skeleton width="55%" height={28} />
        <Skeleton width="35%" height={16} />
      </View>
      <View style={{ flexDirection: "row", gap: space[4] }}>
        <Skeleton width="40%" height={40} />
        <Skeleton width="40%" height={40} />
      </View>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: space[2] }}>
          <Skeleton width="60%" height={18} />
          <Skeleton width="35%" height={14} />
        </View>
      ))}
    </View>
  );
}

function Visits({ visits, empty }: { visits: Schemas["ClientVisit"][]; empty: string }) {
  const { t, language } = useApp();
  const workspace = useWorkspace();
  const zone = workspace.state === "ready" ? workspace.location.timezone : "Africa/Addis_Ababa";
  const range = useRange(zone);
  if (visits.length === 0)
    return (
      <Text role="body" tone="muted">
        {empty}
      </Text>
    );
  return (
    <View>
      {visits.map((v, i) => {
        const prefs = defaultDisplayPreferences(calendarLanguage(language), v.timezone);
        const time = range(v.start, v.end);
        const services = v.items
          .map(
            (item) => item.names.service?.[language] ?? item.names.service?.en ?? item.serviceName,
          )
          .join(language === "am" ? "፣ " : ", ");
        return (
          <View key={v.id}>
            {i > 0 ? <Divider inset={0} /> : null}
            <View style={{ paddingVertical: space[3], gap: space[1] }}>
              <Text role="label">{formatDualDate(v.start, prefs, { weekday: true }).primary}</Text>
              <Text role="caption" tone="muted" numeric>
                {[time.standard, time.ethiopian].filter(Boolean).join(" · ")}
              </Text>
              <Text role="body">{services}</Text>
              {v.items[0]?.staffName ? (
                <Text role="caption" tone="muted">
                  {t("mobile.today.withStaff", { name: v.items[0].staffName })}
                </Text>
              ) : null}
              {v.status !== "CONFIRMED" && v.status !== "COMPLETED" ? (
                <Text role="caption">{t(`status.${v.status}` as MessageKey)}</Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function NoteForm({
  orgId,
  customerId,
  onAdded,
}: {
  orgId: string;
  customerId: string;
  onAdded: () => void;
}) {
  const { api, t } = useApp();
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("GENERAL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setError(null);
    const { data } = await api.POST("/v1/orgs/{orgId}/customers/{customerId}/notes", {
      params: { path: { orgId, customerId } },
      body: { kind, body: body.trim() },
    });
    setBusy(false);
    if (data) {
      setBody("");
      setKind("GENERAL");
      onAdded();
    } else setError(t("error.generic"));
  }

  return (
    <View style={{ gap: space[3] }}>
      <TextField
        label={t("portal.clients.noteText")}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={2000}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {KINDS.map((k) => (
          <Chip
            key={k}
            label={t(`portal.clients.note.${k}`)}
            selected={kind === k}
            onPress={() => setKind(k)}
          />
        ))}
      </View>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <View style={{ alignSelf: "flex-start" }}>
        <Button
          label={t("portal.clients.addNote")}
          loading={busy}
          disabled={!body.trim()}
          onPress={add}
        />
      </View>
    </View>
  );
}
