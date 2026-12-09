"use client";

import { useState, useTransition, type FormEvent } from "react";
import {
  Field,
  FormMessage,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/business/ui";
import type { Language } from "@beavent/i18n";
import { StepUpFields } from "@/components/business/StepUpFields";
import { translator } from "@/lib/i18n";
import { embedSnippet, type EmbedColorMode, type EmbedLanguage } from "@/lib/embed";
import { saveEmbedSettings, type EmbedFormState } from "./actions";

interface Values {
  origins: string[];
  language: EmbedLanguage;
  colorMode: EmbedColorMode;
}

/** Settings of the website booking form, and the snippet that follows what was last saved. */
export function EmbedForm({
  language,
  orgId,
  business,
  siteOrigin,
  places,
  events,
  ticketsFrameTitle,
  initial,
  frameTitle,
  labels,
}: {
  language: Language;
  orgId: string;
  business: string;
  siteOrigin: string | null;
  places: { slug: string; name: string }[];
  /** Published events, for the ticket widget's code. */
  events: { slug: string; name: string }[];
  /** "Tickets for {event}": the frame's title, with the event's name put in. */
  ticketsFrameTitle: string;
  initial: Values;
  frameTitle: string;
  labels: Record<string, string>;
}) {
  const t = translator(language);
  // Submitted by hand, so what was typed stays when the answer is "a fresh code first" (a form action clears the fields).
  const [state, setState] = useState<EmbedFormState>({});
  const [pending, start] = useTransition();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    start(async () => setState(await saveEmbedSettings(language, orgId, state, form)));
  };
  // The snippet shows what is saved (the server's answer once there is one), not what is half typed.
  const saved: Values = {
    origins: state.done ? (state.origins ?? initial.origins) : initial.origins,
    language: state.done ? (state.language ?? initial.language) : initial.language,
    colorMode: state.done ? (state.colorMode ?? initial.colorMode) : initial.colorMode,
  };
  const [place, setPlace] = useState(places[0]?.slug ?? "");
  const [copied, setCopied] = useState(false);
  const snippet =
    siteOrigin && place
      ? embedSnippet({
          siteOrigin,
          business,
          location: place,
          language: saved.language,
          colorMode: saved.colorMode,
          title: frameTitle,
        })
      : null;
  const [eventSlug, setEventSlug] = useState(events[0]?.slug ?? "");
  const [copiedTickets, setCopiedTickets] = useState(false);
  const eventName = events.find((e) => e.slug === eventSlug)?.name ?? "";
  const ticketSnippet =
    siteOrigin && eventSlug
      ? embedSnippet({
          siteOrigin,
          kind: "tickets",
          business,
          location: eventSlug,
          language: saved.language,
          colorMode: saved.colorMode,
          title: ticketsFrameTitle.replace("{event}", eventName),
        })
      : null;
  const ticketsPreviewHref = ticketSnippet
    ? `${siteOrigin}/embed/tickets/${encodeURIComponent(business)}/${encodeURIComponent(eventSlug)}`
    : null;
  const previewHref = snippet
    ? `${siteOrigin}/embed/book/${encodeURIComponent(business)}/${encodeURIComponent(place)}`
    : null;
  return (
    <div className="flex flex-col gap-8">
      <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
        <Field label={labels.origins!} hint={labels.originsHint}>
          <textarea
            name="origins"
            rows={4}
            defaultValue={initial.origins.join("\n")}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            placeholder="https://www.example.com"
            className={`${inputClass} font-mono`}
          />
        </Field>
        {initial.origins.length === 0 && !state.done ? (
          <p className="bv-type-caption text-fg-muted">{labels.originsNone}</p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={labels.language!}>
            <select name="language" defaultValue={initial.language} className={inputClass}>
              <option value="am">{labels.langAm}</option>
              <option value="en">{labels.langEn}</option>
            </select>
          </Field>
          <Field label={labels.mode!} hint={labels.modeHint}>
            <select name="colorMode" defaultValue={initial.colorMode} className={inputClass}>
              <option value="AUTO">{labels.modeAuto}</option>
              <option value="LIGHT">{labels.modeLight}</option>
              <option value="DARK">{labels.modeDark}</option>
            </select>
          </Field>
        </div>
        {state.stepUp ? (
          <StepUpFields
            language={language}
            why={t("portal.embed.stepUp.why")}
            onCancel={() => setState({})}
          />
        ) : null}
        <div className="flex items-center gap-4">
          <button className={buttonClass} disabled={pending}>
            {state.stepUp ? t("portal.embed.confirm") : labels.save}
          </button>
          <FormMessage error={state.error} done={state.done ? labels.saved : undefined} />
        </div>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="bv-type-title2">{labels.snippet}</h2>
        <p className="bv-type-caption max-w-prose text-fg-muted">{labels.snippetHint}</p>
        {snippet ? (
          <>
            {places.length > 1 ? (
              <Field label={labels.place!}>
                <select
                  value={place}
                  onChange={(e) => setPlace(e.target.value)}
                  className={`${inputClass} max-w-xs`}
                >
                  {places.map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <pre
              tabIndex={0}
              className="bv-type-caption overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-fg"
            >
              <code>{snippet}</code>
            </pre>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(snippet);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2500);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? labels.copied : labels.copy}
              </button>
              {previewHref ? (
                <a
                  href={previewHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bv-type-label inline-flex min-h-12 items-center px-3 text-primary underline underline-offset-4"
                >
                  {labels.preview}
                </a>
              ) : null}
            </div>
          </>
        ) : (
          <p className="bv-type-body text-fg-muted">{labels.noPlace}</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="bv-type-title2">{labels["tickets.title"]}</h2>
        <p className="bv-type-caption max-w-prose text-fg-muted">{labels["tickets.hint"]}</p>
        {ticketSnippet ? (
          <>
            {events.length > 1 ? (
              <Field label={labels["tickets.event"]!}>
                <select
                  value={eventSlug}
                  onChange={(e) => setEventSlug(e.target.value)}
                  className={`${inputClass} max-w-md`}
                >
                  {events.map((e) => (
                    <option key={e.slug} value={e.slug}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <pre
              tabIndex={0}
              className="bv-type-caption overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-fg"
            >
              <code>{ticketSnippet}</code>
            </pre>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(ticketSnippet);
                    setCopiedTickets(true);
                    setTimeout(() => setCopiedTickets(false), 2500);
                  } catch {
                    setCopiedTickets(false);
                  }
                }}
              >
                {copiedTickets ? labels.copied : labels.copy}
              </button>
              {ticketsPreviewHref ? (
                <a
                  href={ticketsPreviewHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bv-type-label inline-flex min-h-12 items-center px-3 text-primary underline underline-offset-4"
                >
                  {labels.preview}
                </a>
              ) : null}
            </div>
          </>
        ) : (
          <p className="bv-type-body text-fg-muted">{labels["tickets.none"]}</p>
        )}
      </section>
    </div>
  );
}
