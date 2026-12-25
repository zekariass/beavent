import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  ActionBar,
  Banner,
  Bleed,
  Chip,
  OptionRow,
  Row,
  Rows,
  Screen,
  ScreenScroll,
  Section,
  Skeleton,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { dualInline } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { useVendorFormat } from "@/components/vendors/format";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import { birrText } from "@/lib/money";
import { birrToMinor, canQuote, quoteBody, VALID_DAYS, type QuoteDraft } from "@/logic/vendors";

type Lead = Schemas["Lead"];
type Pkg = Schemas["VendorPackage"];
type Preview = Schemas["QuotePreview"];

/** How long to wait after the last keystroke before asking the server what the quote comes to. */
const PREVIEW_DELAY_MS = 450;

/**
 * Send a quote (Figma V-09): a package (or a custom price), a note, the deposit and how long the quote is valid. The
 * amounts at the bottom, "Customer pays", "Beavent fee" and "You get", are the server's own (the preview endpoint, the
 * same pricing code as the order): the app never works out a fee. The deposit percentage, free-cancellation day and
 * when the rest is due follow the vendor's settings; the form shows what the quote will say.
 */
export default function QuoteScreen() {
  const { leadId } = useLocalSearchParams<{ leadId: string }>();
  const { t, api } = useApp();
  const workspace = useVendorWorkspace();
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  const manage = workspace.state === "ready" && workspace.rights.manage;
  const [lead, reloadLead] = useRemote<Lead>(
    useCallback(async () => {
      if (!orgId) return null;
      return api.GET("/v1/orgs/{orgId}/quote-requests/{leadId}", {
        params: { path: { orgId, leadId: leadId! } },
      });
    }, [api, orgId, leadId]),
  );
  // Packages and the vendor's defaults need `vendor.manage` (docs/11 §7); a member with only `vendor.quotes` quotes a
  // custom price (backend gap recorded in the report).
  const [packages] = useRemote<{ items: Pkg[] }>(
    useCallback(async () => {
      if (!orgId) return null;
      if (!manage) return { data: { items: [] }, response: { status: 200 } };
      return api.GET("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } } });
    }, [api, orgId, manage]),
  );
  const [profile] = useRemote<Schemas["VendorProfile"] | null>(
    useCallback(async () => {
      if (!orgId) return null;
      if (!manage) return { data: null, response: { status: 200 } };
      return api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } });
    }, [api, orgId, manage]),
  );
  const title = t("vendorConsole.quote.title");
  if (!allowed(workspace, "quotes"))
    return <Blocked workspace={workspace} need="quotes" title={title} />;
  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title }} />
      <RemoteGate remote={lead} reload={reloadLead} rows={6}>
        {(found) =>
          packages.state === "loading" || profile.state === "loading" ? (
            <ScreenScroll top>
              <Skeleton height={20} width="80%" />
              <Skeleton height={120} />
              <Skeleton height={52} />
            </ScreenScroll>
          ) : (
            <Form
              orgId={workspace.orgId}
              manage={workspace.rights.manage}
              lead={found}
              packages={
                packages.state === "ready"
                  ? packages.data.items.filter(
                      (p) => p.status === "ACTIVE" && p.categoryCode === found.category.code,
                    )
                  : []
              }
              defaultDeposit={
                profile.state === "ready" && profile.data?.depositPercent
                  ? profile.data.depositPercent
                  : null
              }
            />
          )
        }
      </RemoteGate>
    </Screen>
  );
}

function Form({
  orgId,
  manage,
  lead,
  packages,
  defaultDeposit,
}: {
  orgId: string;
  manage: boolean;
  lead: Lead;
  packages: Pkg[];
  defaultDeposit: number | null;
}) {
  const { t, api, language } = useApp();
  const router = useRouter();
  const toast = useToast();
  const f = useVendorFormat();
  const first = packages[0];
  const [draft, setDraft] = useState<QuoteDraft>(() =>
    first ? fromPackage(first, f.named(first.name)) : custom(),
  );
  const [isCustom, setIsCustom] = useState(!first);
  // What the server said the quote comes to, for the form as it was when asked (`key`).
  const [answer, setAnswer] = useState<
    | { key: string; data: Preview; message?: undefined }
    | { key: string; data?: undefined; message: string }
    | null
  >(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const body = quoteBody(draft, lead.guests);
  const bodyKey = JSON.stringify(body);
  // The preview follows the form: after a pause, ask the server what the quote would come to. An answer to an older
  // form is not shown (the amounts go back to loading until the new one arrives).
  useEffect(() => {
    if (!body) return;
    let current = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { data, error: problem } = await api.POST(
            "/v1/orgs/{orgId}/quote-requests/{leadId}/quote-preview",
            { params: { path: { orgId, leadId: lead.id } }, body },
          );
          if (!current) return;
          setAnswer(
            data
              ? { key: bodyKey, data }
              : {
                  key: bodyKey,
                  message: problemMessage(problem, t, {
                    language,
                    fallback: t("vendorConsole.quote.previewError"),
                  }),
                },
          );
        } catch {
          if (current) setAnswer({ key: bodyKey, message: t("error.offline") });
        }
      })();
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bodyKey` stands for `body`
  }, [bodyKey, api, orgId, lead.id]);
  const preview:
    | { state: "idle" | "loading" }
    | { state: "ready"; data: Preview }
    | { state: "failed"; message: string } = !body
    ? { state: "idle" }
    : answer?.key !== bodyKey
      ? { state: "loading" }
      : answer.data
        ? { state: "ready", data: answer.data }
        : { state: "failed", message: answer.message };

  const set = (patch: Partial<QuoteDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const package_ = packages.find((p) => p.id === draft.packageId);
  const typed = birrToMinor(draft.price);
  const discount = package_ && typed > 0 && typed < package_.price.amountMinor ? package_ : null;
  const day = f.shortDay(lead.eventOn);
  const ready = preview.state === "ready";

  async function send() {
    if (!body) return;
    setSending(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST(
        "/v1/orgs/{orgId}/quote-requests/{leadId}/quote",
        {
          params: { path: { orgId, leadId: lead.id } },
          body,
        },
      );
      if (data) {
        toast.show(t("vendorConsole.quote.sent"));
        router.dismissTo("/vendors/requests");
      } else
        setError(
          problemMessage(problem, t, { language, fallback: t("vendorConsole.quote.sendError") }),
        );
    } catch {
      setError(t("error.offline"));
    }
    setSending(false);
  }

  if (!canQuote(lead))
    return (
      <ScreenScroll top>
        <Banner tone="info">{t("vendorConsole.quote.closed")}</Banner>
      </ScreenScroll>
    );

  return (
    <>
      <ScreenScroll top>
        <Text role="bodySmall" tone="muted">
          {[
            lead.customerName,
            f.eventType(lead.eventType),
            dualInline(day),
            f.guests(lead.guests),
            lead.place,
          ].join(" \u00B7 ")}
          {lead.notes ? ` \u201C${lead.notes}\u201D` : ""}
        </Text>
        {lead.quote ? (
          <Banner tone="info">
            {t("vendorConsole.quote.replaces", { total: f.money(lead.quote.total) })}
          </Banner>
        ) : null}

        <Section title={t("vendorConsole.quote.package")}>
          <Rows>
            {packages.map((p) => (
              <Bleed key={p.id}>
                <OptionRow
                  title={f.named(p.name)}
                  subtitle={`${f.money(p.price)} ${t(p.pricing === "PER_GUEST" ? "vendorConsole.perGuest" : "vendorConsole.forEvent")}`}
                  selected={!isCustom && draft.packageId === p.id}
                  onPress={() => {
                    setIsCustom(false);
                    setDraft((d) => ({
                      ...fromPackage(p, f.named(p.name)),
                      depositPercent: d.depositPercent,
                      validDays: d.validDays,
                      note: d.note,
                    }));
                  }}
                />
              </Bleed>
            ))}
            <Bleed>
              <OptionRow
                title={t("vendorConsole.quote.custom")}
                subtitle={t("vendorConsole.quote.customHint")}
                selected={isCustom}
                onPress={() => {
                  setIsCustom(true);
                  setDraft((d) => ({
                    ...custom(),
                    depositPercent: d.depositPercent,
                    validDays: d.validDays,
                    note: d.note,
                  }));
                }}
              />
            </Bleed>
          </Rows>
        </Section>

        {isCustom ? (
          <>
            <TextField
              label={t("vendorConsole.quote.description")}
              value={draft.description}
              onChangeText={(description) => set({ description })}
              maxLength={200}
            />
            <View style={{ gap: space[2] }}>
              <Text role="label">{t("vendorConsole.quote.pricing")}</Text>
              <View style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}>
                {(["PER_GUEST", "FIXED"] as const).map((p) => (
                  <Chip
                    key={p}
                    label={t(
                      p === "PER_GUEST"
                        ? "vendorConsole.pricing.PER_GUEST"
                        : "vendorConsole.pricing.FIXED",
                    )}
                    selected={draft.pricing === p}
                    onPress={() => set({ pricing: p })}
                  />
                ))}
              </View>
            </View>
          </>
        ) : null}

        <TextField
          label={t(
            draft.pricing === "PER_GUEST"
              ? "vendorConsole.quote.priceGuest"
              : "vendorConsole.quote.priceEvent",
          )}
          value={draft.price}
          onChangeText={(price) => set({ price })}
          keyboardType="decimal-pad"
          helper={
            discount
              ? t("vendorConsole.quote.discount", { price: f.money(discount.price) })
              : undefined
          }
        />
        <TextField
          label={t("vendorConsole.quote.note")}
          value={draft.note}
          onChangeText={(note) => set({ note })}
          maxLength={1000}
          multiline
        />
        <TextField
          label={t("vendorConsole.quote.depositPercent")}
          value={draft.depositPercent}
          onChangeText={(depositPercent) =>
            set({ depositPercent: depositPercent.replace(/\D/g, "").slice(0, 3) })
          }
          keyboardType="number-pad"
          placeholder={defaultDeposit ? String(defaultDeposit) : undefined}
          helper={
            ready
              ? t("vendorConsole.quote.depositHelper", {
                  percent: preview.data.depositPercent,
                  amount: f.money(preview.data.deposit),
                })
              : t("vendorConsole.quote.depositDefault")
          }
        />
        <View style={{ gap: space[2] }}>
          <Text role="label">{t("vendorConsole.quote.validFor")}</Text>
          <View style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}>
            {VALID_DAYS.map((days) => (
              <Chip
                key={days}
                label={t("vendorConsole.quote.days", { count: days })}
                selected={draft.validDays === days}
                onPress={() => set({ validDays: days })}
              />
            ))}
          </View>
          <Text role="caption" tone="muted">
            {ready
              ? t("vendorConsole.quote.validUntil", {
                  date: dualInline(f.instant(preview.data.validUntil, lead.timezone).day),
                })
              : t("vendorConsole.quote.validHelper")}
          </Text>
        </View>

        {preview.state === "failed" ? <Banner tone="danger">{preview.message}</Banner> : null}
        <Rows bottomLine={false}>
          <Amount
            label={t("vendorConsole.quote.customerPays")}
            value={ready ? f.money(preview.data.total) : null}
            strong
          />
          <Amount
            label={t("vendorConsole.quote.fee")}
            value={ready ? `\u2212 ${f.money(preview.data.fee)}` : null}
          />
          <Amount
            label={t("vendorConsole.quote.youGet")}
            value={ready ? f.money(preview.data.youGet) : null}
            strong
          />
        </Rows>
        {ready ? (
          <View style={{ gap: space[1] }}>
            <Text role="caption" tone="muted">
              {t("vendorConsole.quote.restDue", {
                amount: f.money(preview.data.balance),
                date: dualInline(f.shortDay(preview.data.balanceDueOn)),
              })}
            </Text>
            <Text role="caption" tone="muted">
              {t("vendorConsole.quote.freeCancel", {
                date: dualInline(f.shortDay(preview.data.freeCancelOn)),
              })}
            </Text>
            {manage ? (
              <Text role="caption" tone="muted">
                {t("vendorConsole.quote.defaultsHint")}
              </Text>
            ) : null}
          </View>
        ) : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </ScreenScroll>
      <ActionBar
        primary={{
          label: t("vendorConsole.quote.send"),
          onPress: () => void send(),
          loading: sending,
          disabled: !ready || sending,
        }}
      />
    </>
  );
}

function Amount({
  label,
  value,
  strong,
}: {
  label: string;
  value: string | null;
  strong?: boolean;
}) {
  return (
    <Row
      title={label}
      trailing={value ?? <Skeleton width={72} height={16} />}
      trailingTone={strong ? "strong" : "muted"}
      accessibilityLabel={value ? `${label}: ${value}` : label}
    />
  );
}

function fromPackage(p: Pkg, name: string): QuoteDraft {
  return {
    packageId: p.id,
    description: name,
    pricing: p.pricing,
    price: birrText(p.price.amountMinor),
    depositPercent: "",
    validDays: 7,
    note: "",
  };
}

function custom(): QuoteDraft {
  return {
    packageId: null,
    description: "",
    pricing: "PER_GUEST",
    price: "",
    depositPercent: "",
    validDays: 7,
    note: "",
  };
}
