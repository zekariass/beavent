import type { Language } from "@beavent/i18n";
import { eventStartText } from "@beavent/venue";
import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { translator } from "@/lib/i18n";

/** How an event stands for someone who holds tickets to it. `open` shows nothing. */
export type HolderEventState = "open" | "postponed" | "cancelled";

const FILL = {
  postponed: "bg-warning-subtle",
  cancelled: "bg-danger-subtle",
} as const;

/**
 * What a ticket holder is told when the event is not happening as planned (frames EV3 and EV4): cancelled (the tickets
 * are void, and what happens to the money) or postponed (the new date, the tickets stay valid). The words are the
 * title and the body; the fill only helps. Actions (keep or refund) are the children.
 */
export function EventStateBanner({
  language,
  state,
  timezone,
  newStartsAt,
  paid,
  children,
}: {
  language: Language;
  state: HolderEventState;
  timezone: string;
  /** The new date of a postponed event. */
  newStartsAt?: string;
  /** The order was paid online: what a cancellation does with the money is said. */
  paid?: boolean;
  children?: ReactNode;
}) {
  if (state === "open") return null;
  const t = translator(language);
  const title =
    state === "cancelled"
      ? t("tickets.state.cancelled.title")
      : newStartsAt
        ? t("tickets.state.postponed.title", {
            time: eventStartText(newStartsAt, timezone, language),
          })
        : t("tickets.state.postponed.titlePlain");
  const body =
    state === "cancelled"
      ? t(paid ? "tickets.state.cancelled.yours" : "web.event.cancelledFree")
      : t("tickets.state.postponed.body");
  return (
    <section
      role={state === "cancelled" ? "alert" : "status"}
      className={`flex flex-col gap-3 rounded-lg px-4 py-4 ${FILL[state]}`}
    >
      <div className="flex gap-3">
        <span aria-hidden="true" className="mt-0.5 text-fg">
          <Icon name={state === "cancelled" ? "cancel" : "info"} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="bv-type-body-strong text-fg">{title}</h2>
          <p className="bv-type-body text-fg">{body}</p>
        </div>
      </div>
      {children}
    </section>
  );
}
