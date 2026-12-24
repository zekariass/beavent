import { problemMessage, type Language, type Translate } from "@beavent/i18n";

/**
 * The sentence for a call that did not work, in the reader's language: no answer at all is "you are offline", a status
 * the caller has its own words for comes first (`own`), and anything else is the API's problem turned into a sentence.
 */
export function failureText(
  failure: { status: number; problem?: unknown },
  t: Translate,
  language: Language,
  own: Partial<Record<number, string>> = {},
): string {
  if (failure.status === 0) return t("error.offline");
  return own[failure.status] ?? problemMessage(failure.problem, t, { language });
}
