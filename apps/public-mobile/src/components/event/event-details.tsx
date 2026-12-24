import type { Schemas } from "@beavent/api-client";
import { Button, Divider, Section, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { dualClock, eventRefundLine, pick } from "@beavent/venue";
import { Linking, View } from "react-native";

import { paragraphsOf } from "@/tickets/event-page.ts";

type PublicEvent = Schemas["PublicEvent"];

/** Only web links open: the organizer types them, so a link that is not http or https is left out. */
const isWebLink = (url: string) => /^https?:\/\//i.test(url);

/**
 * What the organizer wrote about the event, below the tickets (frame B4 and the web page): the description with its
 * highlights, the programme, the line-up, questions and answers, what is good to know (age, refunds, tickets per order),
 * links and co-hosts. Every part is left out when the organizer did not fill it in. Rows with dividers, no cards (DD9).
 * `description` is the text in the reader's language already chosen by the page.
 */
export function EventDetails({
  event,
  description,
}: {
  event: PublicEvent;
  description: string | undefined;
}) {
  const { t, language } = useApp();
  const content = event.content;
  const paragraphs = paragraphsOf(description);
  const highlights = content.highlights ?? [];
  const agenda = content.agenda ?? [];
  const lineup = content.lineup ?? [];
  const faqs = content.faqs ?? [];
  const links = (content.links ?? []).filter((l) => isWebLink(l.url));
  const cohosts = content.cohosts ?? [];
  const refund = eventRefundLine(
    event.settings,
    event.postponement,
    event.schedule?.timezone ?? event.pattern?.timezone ?? "Africa/Addis_Ababa",
    language,
    t,
  );

  return (
    <>
      {paragraphs.length > 0 || highlights.length > 0 ? (
        <Section title={t("event.about")}>
          {paragraphs.map((p, i) => (
            <Text key={i} role="body">
              {p}
            </Text>
          ))}
          {highlights.map((h, i) => (
            <Text key={i} role="body">
              {`• ${pick(h, language)}`}
            </Text>
          ))}
        </Section>
      ) : null}

      {agenda.length > 0 ? (
        <Section title={t("event.agenda")}>
          <View>
            {agenda.map((a, i) => {
              const clock = a.time ? dualClock(a.time, language) : null;
              return (
                <View key={i}>
                  {i > 0 ? <Divider inset={0} /> : null}
                  <View style={{ paddingVertical: space[3], gap: space[1] }}>
                    {clock ? (
                      <Text role="label" tone="muted" numeric>
                        {`${clock.primary} (${clock.secondary})`}
                      </Text>
                    ) : null}
                    <Text role="bodyStrong">{pick(a.title, language)}</Text>
                    {a.description ? (
                      <Text role="label" tone="muted">
                        {pick(a.description, language)}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        </Section>
      ) : null}

      {lineup.length > 0 ? (
        <Section title={t("event.lineup")}>
          <View>
            {lineup.map((p, i) => (
              <View key={i}>
                {i > 0 ? <Divider inset={0} /> : null}
                <View style={{ paddingVertical: space[3], gap: space[1] }}>
                  <Text role="bodyStrong">{p.name}</Text>
                  {p.role ? (
                    <Text role="label" tone="muted">
                      {pick(p.role, language)}
                    </Text>
                  ) : null}
                  {p.bio ? <Text role="label">{pick(p.bio, language)}</Text> : null}
                </View>
              </View>
            ))}
          </View>
        </Section>
      ) : null}

      {faqs.length > 0 ? (
        <Section title={t("event.faqs")}>
          <View>
            {faqs.map((f, i) => (
              <View key={i}>
                {i > 0 ? <Divider inset={0} /> : null}
                <View style={{ paddingVertical: space[3], gap: space[1] }}>
                  <Text role="bodyStrong">{pick(f.question, language)}</Text>
                  <Text role="body" tone="muted">
                    {pick(f.answer, language)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </Section>
      ) : null}

      <Section title={t("event.good")}>
        <View>
          {[
            event.settings.minAge ? t("event.minAge", { age: event.settings.minAge }) : null,
            refund || null,
            t("event.maxPerOrder", { count: event.settings.maxTicketsPerOrder }),
          ]
            .filter((line): line is string => !!line)
            .map((line, i) => (
              <View key={i}>
                {i > 0 ? <Divider inset={0} /> : null}
                <View style={{ paddingVertical: space[3] }}>
                  <Text role="body">{line}</Text>
                </View>
              </View>
            ))}
        </View>
      </Section>

      {cohosts.length > 0 ? (
        <Section title={t("event.hostedWith")}>
          <View style={{ alignItems: "flex-start" }}>
            {cohosts.map((h, i) =>
              h.url && isWebLink(h.url) ? (
                <Button
                  key={i}
                  flush
                  variant="tertiary"
                  label={h.name}
                  onPress={() => void Linking.openURL(h.url as string)}
                />
              ) : (
                <Text key={i} role="body" style={{ paddingVertical: space[2] }}>
                  {h.name}
                </Text>
              ),
            )}
          </View>
        </Section>
      ) : null}

      {links.length > 0 ? (
        <Section title={t("event.links")}>
          <View style={{ alignItems: "flex-start" }}>
            {links.map((l, i) => (
              <Button
                key={i}
                flush
                variant="tertiary"
                label={l.label}
                onPress={() => void Linking.openURL(l.url)}
              />
            ))}
          </View>
        </Section>
      ) : null}
    </>
  );
}
