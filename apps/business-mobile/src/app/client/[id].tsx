import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Chip,
  Divider,
  Icon,
  Screen,
  Section,
  Skeleton,
  StatusLabel,
  Text,
  TextField,
  useApp,
  Row,
  Rows,
} from "@beavent/native";
import { layout, radius, space } from "@beavent/ui";
import { calendarLanguage, dualInline, localDateOf } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { ProblemState } from "@/components/problem-state";
import { useRange, type Visit } from "@/components/visit";
import { statusTone } from "@/components/visit-row";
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
  const [addingNote, setAddingNote] = useState(false);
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
      <Stack.Screen options={{ title: t("mobile.client.title") }} />
      {alerts.length > 0 ? (
        <Banner tone="warning">
          {alerts.map((a) => `${t(`portal.clients.note.${a.kind}`)}: ${a.body}`).join("\n")}
        </Banner>
      ) : null}
      <View style={{ gap: space[3] }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[3] }}>
          <View style={{ flex: 1, gap: space[1] }}>
            <Text role="headline" accessibilityRole="header">
              {client.name}
            </Text>
            <Text role="bodySmall" tone="muted">
              {t("portal.clients.since", {
                date: dualInline(formatDualDate(client.firstSeenAt, prefs)),
              })}
            </Text>
          </View>
          {client.phone ? (
            <Button
              size="sm"
              variant="secondary"
              label={t("mobile.client.call")}
              accessibilityLabel={`${t("venue.call")} ${client.phone}`}
              onPress={() => Linking.openURL(`tel:${client.phone}`)}
            />
          ) : null}
        </View>
        {client.blocked ? <Banner tone="danger">{t("portal.clients.blockedBanner")}</Banner> : null}
        <Text role="bodyMedium" tone="muted" numeric>
          {[
            t("mobile.client.visitsCount", { count: client.stats.visits }),
            client.lastVisitAt
              ? t("mobile.client.lastVisitOn", {
                  date: dualInline(formatDualDate(client.lastVisitAt, prefs, { weekday: true })),
                })
              : t("mobile.client.never"),
            stats,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </View>

      {client.upcoming.length > 0 || client.past.length === 0 ? (
        <Section title={t("portal.clients.upcoming")}>
          <Visits visits={client.upcoming} empty={t("portal.clients.noUpcoming")} />
        </Section>
      ) : null}

      <Section title={t("portal.clients.past")}>
        <Visits visits={client.past} empty={t("portal.clients.noPast")} />
      </Section>

      <Section
        title={t("portal.clients.notes")}
        {...(client.you.edit
          ? {
              action: {
                label: t("portal.clients.addNote"),
                onPress: () => setAddingNote((open) => !open),
              },
            }
          : {})}
      >
        {addingNote && client.you.edit ? (
          <NoteForm
            orgId={workspace.orgId}
            customerId={client.id}
            onAdded={() => {
              setAddingNote(false);
              setAttempt((n) => n + 1);
            }}
          />
        ) : null}
        {client.notes.length === 0 ? (
          <Text role="body" tone="muted">
            {t("portal.clients.noNotes")}
          </Text>
        ) : (
          <Rows>
            {client.notes.map((n) => (
              <Row
                key={n.id}
                title={n.body}
                subtitle={[
                  n.kind === "GENERAL" ? null : t(`portal.clients.note.${n.kind}`),
                  dualInline(formatDualDate(n.createdAt, prefs)),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
          </Rows>
        )}
      </Section>

      {client.tags.length > 0 ? (
        <Section title={t("mobile.client.tags")}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
            {client.tags.map((tag) => (
              <TagPill key={tag} label={tag} />
            ))}
          </View>
        </Section>
      ) : null}

      {client.forms.length > 0 ? (
        <Section title={t("portal.clients.forms")}>
          <Rows>
            {client.forms.map((f) => (
              <Row
                key={f.id}
                title={f.title[language] ?? f.title.en ?? Object.values(f.title)[0] ?? ""}
                subtitle={t("mobile.client.answered", {
                  date: dualInline(formatDualDate(f.submittedAt, prefs)),
                })}
              />
            ))}
          </Rows>
        </Section>
      ) : null}

      {client.patchTests.length > 0 ? (
        <Section title={t("portal.clients.patchTests")}>
          <Rows>
            {client.patchTests.map((p) => {
              const expired = !!p.validUntil && Date.parse(p.validUntil) < openedAt;
              return (
                <Row
                  key={p.id}
                  title={
                    p.serviceName[language] ??
                    p.serviceName.en ??
                    Object.values(p.serviceName)[0] ??
                    ""
                  }
                  subtitle={[
                    dualInline(formatDualDate(p.performedAt, prefs)),
                    p.validUntil
                      ? expired
                        ? t("portal.clients.patch.expired")
                        : t("portal.clients.patch.validUntil", {
                            date: dualInline(formatDualDate(p.validUntil, prefs)),
                          })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    <StatusLabel
                      tone={
                        p.result === "FAIL"
                          ? "danger"
                          : expired
                            ? "warning"
                            : p.result === "PASS"
                              ? "success"
                              : "neutral"
                      }
                      label={t(`portal.clients.patch.${p.result}`)}
                    />
                  }
                />
              );
            })}
          </Rows>
        </Section>
      ) : null}
    </Screen>
  );
}

/** A tag the business put on the client: a quiet outlined pill, not a button. */
function TagPill({ label }: { label: string }) {
  const { colors } = useApp();
  return (
    <View
      style={{
        minHeight: 36,
        paddingHorizontal: 14,
        borderRadius: radius.full,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surfaceRaised,
        justifyContent: "center",
      }}
    >
      <Text role="label">{label}</Text>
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
  const router = useRouter();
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
        const day = formatDualDate(v.start, prefs, { weekday: true });
        const time = range(v.start);
        const services = v.items
          .map(
            (item) => item.names.service?.[language] ?? item.names.service?.en ?? item.serviceName,
          )
          .join(language === "am" ? "፣ " : ", ");
        const date = localDateOf(v.start, v.timezone);
        return (
          <View key={v.id}>
            {i > 0 ? <Divider inset={0} /> : null}
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`${day.primary}, ${services}`}
              onPress={() => router.push(`/visit/${v.id}?date=${date}`)}
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: space[3],
                paddingVertical: space[4],
              }}
            >
              <View style={{ width: 88, gap: space[0.5] }}>
                <Text role="labelStrong" numeric>
                  {day.primary}
                </Text>
                <Text role="caption" tone="muted" numeric>
                  {day.secondary}
                </Text>
              </View>
              <View style={{ flex: 1, gap: space[1] }}>
                <Text role="body">{services}</Text>
                <Text role="bodySmall" tone="muted" numeric>
                  {[
                    time.primary,
                    v.items[0]?.staffName
                      ? t("mobile.today.withStaff", { name: v.items[0].staffName })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {v.status !== "COMPLETED" ? (
                  <StatusLabel
                    tone={statusTone(v.status as Visit["status"])}
                    label={t(`status.${v.status}` as MessageKey)}
                  />
                ) : null}
              </View>
              <Icon name="chevron" size="sm" tone="textMuted" />
            </Pressable>
          </View>
        );
      })}
      <Divider inset={0} />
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
