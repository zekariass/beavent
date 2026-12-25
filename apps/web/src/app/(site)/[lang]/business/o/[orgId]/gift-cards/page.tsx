import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { calendarLanguage, dualInline } from "@beavent/venue";
import Link from "next/link";
import {
  PageHeader,
  Section,
  StatusLabel,
  formatPrice,
  tableHeadClass,
  tableWrapClass,
  textButtonClass,
  toBirr,
  type StatusTone,
} from "@/components/business/ui";
import { portalApi, unwrap } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { ProgramForm, VoidCard } from "./GiftCardForms";

const PAGE = 20;

const cardTone: Record<string, StatusTone> = {
  ACTIVE: "success",
  PENDING_DELIVERY: "info",
  DEPLETED: "neutral",
  EXPIRED: "neutral",
  VOID: "danger",
};

/** Gift cards (plan 3.8): what the business sells online and the cards sold. The codes are never shown here. */
export default async function GiftCardsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/gift-cards">) {
  const { lang, orgId } = await params;
  const { cursor } = (await searchParams) as { cursor?: string };
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [setup, cards] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/gift-cards/program", { params: { path: { orgId } } }),
    api.GET("/v1/orgs/{orgId}/gift-cards", {
      params: { path: { orgId }, query: { cursor, limit: PAGE } },
    }),
  ]);
  const program = unwrap(setup).program ?? null;
  const list = unwrap(cards);
  const base = `/${language}/business/o/${orgId}`;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), "Africa/Addis_Ababa");
  const date = (iso: string) => dualInline(formatDualDate(new Date(iso), prefs, { year: true }));
  const code = program?.currency ?? "ETB";
  const price = (minor: number, currency = code) => formatPrice(minor, currency, language);

  return (
    <>
      <PageHeader title={t("giftcards.title")} subtitle={t("giftcards.intro")} />

      <Section title={t("giftcards.setup.title")}>
        <ProgramForm
          language={language}
          orgId={orgId}
          values={{
            name: program?.name ?? t("giftcards.title"),
            presets: (program?.presetsMinor ?? [20000, 50000, 100000])
              .map((m) => toBirr(m, code))
              .join(", "),
            min: toBirr(program?.minMinor ?? 10000, code),
            max: toBirr(program?.maxMinor ?? 500000, code),
            validityMonths: program ? (program.validityMonths ?? null) : 12,
            sellOnline: program?.sellOnline ?? true,
          }}
          labels={{
            name: t("giftcards.setup.name"),
            presets: t("giftcards.setup.presets"),
            min: t("giftcards.setup.min"),
            max: t("giftcards.setup.max"),
            validity: t("giftcards.setup.validity"),
            sell: t("giftcards.setup.sell"),
            save: t("giftcards.setup.save"),
          }}
        />
      </Section>

      <Section title={t("giftcards.list.title")}>
        {list.items.length === 0 ? (
          <p role="status" className="bv-type-body text-fg-muted">
            {t("giftcards.list.empty")}
          </p>
        ) : (
          <div className={tableWrapClass}>
            <div
              className={`${tableHeadClass} hidden grid-cols-[1.4fr_1.2fr_1fr_1fr] gap-4 px-4 py-3 md:grid`}
            >
              <span>{t("giftcards.list.colFor")}</span>
              <span>{t("giftcards.list.colLeft")}</span>
              <span>{t("giftcards.list.colEnds")}</span>
              <span>{t("giftcards.list.colStatus")}</span>
            </div>
            <ul className="divide-y divide-border">
              {list.items.map((card) => (
                <li key={card.id} className="flex flex-col gap-2 px-4 py-3">
                  <div className="grid items-center gap-x-4 gap-y-1 md:grid-cols-[1.4fr_1.2fr_1fr_1fr]">
                    <span className="bv-type-body font-semibold">
                      {card.recipientName
                        ? t("giftcards.list.to", { name: card.recipientName })
                        : `…${card.codeLast4}`}
                      {card.purchaserName ? (
                        <span className="bv-type-caption block font-normal text-fg-muted">
                          {card.purchaserName}
                        </span>
                      ) : null}
                    </span>
                    <span className="bv-type-body text-fg-muted tabular-nums">
                      {card.status === "PENDING_DELIVERY"
                        ? price(card.initialMinor, card.currency)
                        : t("giftcards.list.left", {
                            amount: price(card.balanceMinor, card.currency),
                            initial: price(card.initialMinor, card.currency),
                          })}
                    </span>
                    <span className="bv-type-body text-fg-muted">
                      {card.status !== "PENDING_DELIVERY" &&
                      card.expiresAt &&
                      card.status === "ACTIVE" ? (
                        <span className="md:hidden">{t("giftcards.list.colEnds")}: </span>
                      ) : null}
                      {card.status === "PENDING_DELIVERY" && card.deliverAt
                        ? t("giftcards.list.sendsOn", { date: date(card.deliverAt) })
                        : card.expiresAt && card.status === "ACTIVE"
                          ? date(card.expiresAt)
                          : ""}
                    </span>
                    <span>
                      <StatusLabel tone={cardTone[card.status] ?? "neutral"}>
                        {t(`giftcards.status.${card.status}` as MessageKey)}
                      </StatusLabel>
                    </span>
                  </div>
                  {card.status === "ACTIVE" || card.status === "PENDING_DELIVERY" ? (
                    <VoidCard
                      language={language}
                      orgId={orgId}
                      cardId={card.id}
                      labels={{
                        open: t("giftcards.void"),
                        reason: t("giftcards.void.reason"),
                        confirm: t("giftcards.void.confirm"),
                      }}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        {list.page.nextCursor ? (
          <Link
            className={textButtonClass}
            href={`${base}/gift-cards?cursor=${list.page.nextCursor}`}
          >
            {t("giftcards.list.next")}
          </Link>
        ) : null}
      </Section>
    </>
  );
}
