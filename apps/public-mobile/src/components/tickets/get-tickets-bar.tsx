import type { AllInPrices } from "@/hooks/use-ticket-options";
import type { Selection, TicketOption } from "@/tickets/model.ts";

/** What the chosen tickets cost, all in where the all-in price is known; the review has the exact total. */
export function estimateMinor(
  selection: Selection,
  options: TicketOption[],
  allIn: AllInPrices,
): { minor: number; currency: string } {
  let minor = 0;
  let currency = options[0]?.currency ?? "ETB";
  for (const o of options) {
    const n = selection[o.id] ?? 0;
    if (n <= 0) continue;
    currency = o.currency;
    minor += n * (o.pricing === "FREE" ? 0 : (allIn[o.id]?.totalMinor ?? o.priceMinor));
  }
  return { minor, currency };
}
