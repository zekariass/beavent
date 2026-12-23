import type { Language } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import { formatPrice, listClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { whenText } from "../when";
import { CancelForm, PostponeForm, SalesSwitch, type DateChoice } from "./Operations";

type Action = Schemas["LifecycleAction"];

/** What was done to the event, newest first, with where the refunds of a cancellation stand. */
function History({ items, language, zone }: { items: Action[]; language: Language; zone: string }) {
  const t = translator(language);
  if (items.length === 0) {
    return <p className="bv-type-body text-fg-muted">{t("events.ops.history.none")}</p>;
  }
  return (
    <ul className={listClass}>
      {items.map((a) => (
        <li key={a.id} className="flex flex-col gap-1 px-3 py-3">
          <span className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="bv-type-label-strong">{t(`events.ops.history.${a.kind}`)}</span>
            <span className="bv-type-caption text-fg-muted">{whenText(a.at, zone, language)}</span>
          </span>
          {a.reason ? <p className="bv-type-caption text-fg-muted">{a.reason}</p> : null}
          {a.kind === "POSTPONE" && a.oldStartsAt && a.newStartsAt ? (
            <p className="bv-type-caption text-fg-muted">
              {t("events.ops.history.moved", {
                from: whenText(a.oldStartsAt, zone, language),
                to: whenText(a.newStartsAt, zone, language),
              })}
              {a.refundWindowEndsAt
                ? ` · ${t("events.ops.history.window", { time: whenText(a.refundWindowEndsAt, zone, language) })}`
                : ""}
            </p>
          ) : null}
          {a.kind === "CANCEL" ? (
            <>
              <p className="bv-type-caption text-fg-muted tabular-nums">
                {t("events.ops.history.voided", { count: a.ticketsVoided })}
                {" · "}
                {t("events.ops.history.progress", {
                  done: a.ordersRefunded,
                  total: a.ordersToRefund,
                  amount: formatPrice(a.refundedMinor, a.currency ?? "ETB", language),
                })}
              </p>
              <p
                className={`bv-type-label ${a.state === "AWAITING_PREFUND" ? "text-danger" : "text-fg-muted"}`}
              >
                {t(`events.ops.history.state.${a.state}`)}
              </p>
              {a.state === "AWAITING_PREFUND" ? (
                <p role="status" className="bv-type-body rounded-lg bg-danger-subtle px-4 py-3">
                  {t("events.ops.prefund", {
                    amount: formatPrice(a.shortfallMinor, a.currency ?? "ETB", language),
                  })}
                </p>
              ) : null}
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Pause, postpone and cancel, with what was done so far. */
export function ManagePanel({
  language,
  orgId,
  eventId,
  status,
  zone,
  dates,
  tickets,
  refundMinor,
  currency,
  history,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  status: string;
  zone: string;
  /** The dates still to come. */
  dates: DateChoice[];
  /** Tickets good now, and what would go back to payers on a cancellation. */
  tickets: number;
  refundMinor: number;
  currency: string;
  history: Action[];
}) {
  const t = translator(language);
  const over = status === "CANCELLED" || status === "COMPLETED" || status === "ARCHIVED";
  const onSale = status === "PUBLISHED";
  const paused = status === "SALES_PAUSED";
  return (
    <div className="flex max-w-2xl flex-col gap-10">
      <p className="bv-type-title1">
        {t("events.ops.manage.status", { status: t(`portal.events.status.${status as "DRAFT"}`) })}
      </p>

      {over ? (
        <p className="bv-type-body">{t("events.ops.cancel.over")}</p>
      ) : (
        <>
          {onSale || paused ? (
            <section className="flex flex-col gap-3">
              <h2 className="bv-type-title2">
                {t(paused ? "events.ops.resume.title" : "events.ops.pause.title")}
              </h2>
              <SalesSwitch language={language} orgId={orgId} eventId={eventId} paused={paused} />
            </section>
          ) : null}

          {onSale || paused ? (
            <section className="flex flex-col gap-3">
              <h2 className="bv-type-title2">{t("events.ops.postpone.title")}</h2>
              <PostponeForm
                language={language}
                orgId={orgId}
                eventId={eventId}
                timezone={zone}
                dates={dates}
              />
            </section>
          ) : null}

          <section className="flex flex-col gap-3 rounded-xl bg-danger-subtle p-6">
            <h2 className="bv-type-title1">{t("events.ops.cancel.title")}</h2>
            <CancelForm
              language={language}
              orgId={orgId}
              eventId={eventId}
              dates={dates}
              tickets={tickets}
              refundText={formatPrice(refundMinor, currency, language)}
            />
          </section>
        </>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="bv-type-title2">{t("events.ops.history.title")}</h2>
        <History items={history} language={language} zone={zone} />
      </section>
    </div>
  );
}
