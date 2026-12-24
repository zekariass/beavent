import type { Translate } from "@beavent/i18n";
import { ANSWER_TONE, type AnswerState } from "@beavent/venue/vendors";
import { StatusChip } from "@/components/events/ui";

const SUCCESS = "bv-type-label text-success";

/** How a vendor stands on a request, in words (the colour only helps): a quote to look at reads in the success tone. */
export function AnswerLabel({ state, t }: { state: AnswerState; t: Translate }) {
  const label = t(`eventServices.state.${state}`);
  const tone = ANSWER_TONE[state];
  if (tone === "success") return <span className={SUCCESS}>{label}</span>;
  return <StatusChip tone={tone === "info" ? "neutral" : tone}>{label}</StatusChip>;
}
