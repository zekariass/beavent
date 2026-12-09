import type { Schemas } from "@beavent/api-client";
import type { Translate } from "@beavent/i18n";

/**
 * The plain sentence for `Refundable.refundableNote`. The code is an open value: one this app does not know gives
 * no sentence (the amount alone is shown).
 */
export function refundNoteText(t: Translate, note: Schemas["RefundableNote"] | null | undefined) {
  if (!note) return null;
  switch (note.code) {
    case "PASS_FUTURE_DATES_ONLY":
      return note.itemsLeft > 0
        ? t("refund.note.passFuture", { left: note.itemsLeft, total: note.itemsTotal })
        : t("refund.note.passNone");
    default:
      return null;
  }
}
