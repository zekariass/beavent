import Link from "next/link";
import type { ReactNode } from "react";
import {
  attendedDates,
  ratingLine,
  reviewedService,
  reviewScopeOf,
  reviewScopes,
  visitedText,
  type BusinessReview,
  type OrganizerEventReview,
  type ReviewSummary,
  type ReviewScope,
} from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import {
  chipLinkClass,
  listClass,
  Notice,
  PageHeader,
  tabLinkClass,
} from "@/components/business/ui";
import { StarRow } from "@/components/reviews/Stars";
import { EventFilter } from "./EventFilter";
import { ReplyForm, ReportForm, type Labels } from "./ReviewForms";

/** The parts of a review both kinds share; what is different (where, when, what) is a line of its own. */
interface Row {
  id: string;
  rating: number;
  authorName?: string;
  body?: string;
  response?: { body: string };
  hidden: boolean;
  reported: boolean;
  meta: ReactNode;
}

/**
 * The reviews the business answers: of its places, and (an organizer) of its events, one list each, switched by tabs
 * that only exist for what the business does. Answer them, change or take back the answer, report the ones that break
 * the rules. An event's page links here with the event chosen (`eventId`); inbox notices open the events list.
 */
export default async function ReviewsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/reviews">) {
  const { lang, orgId } = await params;
  const query = (await searchParams) as {
    unanswered?: string;
    cursor?: string;
    scope?: string;
    eventId?: string;
  };
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const org = unwrap(await api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }));
  const scopes = reviewScopes(org.capabilities);
  const scope = reviewScopeOf(query.scope, scopes);
  const onlyUnanswered = query.unanswered === "1";
  const eventId = scope === "events" && query.eventId ? query.eventId : undefined;

  const base = `/${language}/business/o/${orgId}/reviews`;
  const href = (over: {
    scope?: ReviewScope;
    unanswered?: boolean;
    eventId?: string;
    cursor?: string;
  }) => {
    const next = over.scope ?? scope;
    const q = new URLSearchParams();
    if (scopes.length > 1 || next !== scopes[0]) q.set("scope", next);
    if (next === "events" && (over.eventId ?? eventId))
      q.set("eventId", (over.eventId ?? eventId)!);
    if (over.unanswered ?? onlyUnanswered) q.set("unanswered", "1");
    if (over.cursor) q.set("cursor", over.cursor);
    const text = q.toString();
    return text ? `${base}?${text}` : base;
  };

  const header = (
    <PageHeader
      title={t("portal.reviews.title")}
      subtitle={t(scope === "events" ? "evrev.intro" : "portal.reviews.intro")}
    />
  );
  const labels: Labels = {
    reply: t("portal.reviews.reply"),
    replyEdit: t("portal.reviews.replyEdit"),
    replyLabel: t("portal.reviews.replyLabel"),
    replySend: t("portal.reviews.replySend"),
    replyRemove: t("portal.reviews.replyRemove"),
    report: t("portal.reviews.report"),
    reportHint: t("portal.reviews.reportHint"),
    reportReason: t("portal.reviews.reportReason"),
    reportDetails: t("portal.reviews.reportDetails"),
    reportSend: t("portal.reviews.reportSend"),
    reasons: {
      INAPPROPRIATE: t("portal.reviews.reason.INAPPROPRIATE"),
      HARASSMENT: t("portal.reviews.reason.HARASSMENT"),
      MISLEADING_PRICE: t("portal.reviews.reason.MISLEADING_PRICE"),
      UNSAFE: t("portal.reviews.reason.UNSAFE"),
      OTHER: t("portal.reviews.reason.OTHER"),
    },
  };

  // The list, and for events the business's events to filter by (a role without the right to list events has no filter).
  const paging = { unanswered: onlyUnanswered, cursor: query.cursor, limit: 20 };
  const events =
    scope === "events"
      ? Promise.all(
          (["UPCOMING", "PAST"] as const).map((tab) =>
            api
              .GET("/v1/orgs/{orgId}/events", {
                params: { path: { orgId }, query: { tab, limit: 100 } },
              })
              .then((r) => r.data?.items ?? [])
              .catch(() => []),
          ),
        ).then((lists) => lists.flat())
      : Promise.resolve([]);
  const result =
    scope === "events"
      ? await api.GET("/v1/orgs/{orgId}/event-reviews", {
          params: { path: { orgId }, query: { ...paging, eventId } },
        })
      : await api.GET("/v1/orgs/{orgId}/reviews", { params: { path: { orgId }, query: paging } });
  const eventList = await events;
  // Without the right to answer reviews, say so instead of an error page.
  if (result.response.status === 403) {
    return (
      <>
        {header}
        <Notice>{t("business-app-gaps2.reviews.forbidden")}</Notice>
      </>
    );
  }
  const page = unwrap<{
    summary: ReviewSummary;
    items: (OrganizerEventReview | BusinessReview)[];
    nextCursor?: string;
  }>(result);
  const summary = ratingLine(page.summary.average, page.summary.count, language, t);

  const rows: Row[] = page.items.map((r) => {
    if ("eventId" in r) {
      const went = r.attendedOn ? attendedDates(r.attendedOn, language) : null;
      return {
        id: r.id,
        rating: r.rating,
        authorName: r.authorName,
        body: r.body,
        response: r.response,
        hidden: r.status !== "PUBLISHED",
        reported: r.reported,
        meta: (
          <>
            <Link
              href={`/${language}/business/o/${orgId}/events/${r.eventId}`}
              className="text-primary hover:underline"
            >
              {r.eventTitle ?? t("evrev.untitled")}
            </Link>
            {went ? (
              <>
                {" · "}
                {t("eventReviews.attended", { date: went.primary })}
                <span className="text-fg-subtle"> · {went.secondary}</span>
              </>
            ) : null}
          </>
        ),
      };
    }
    return {
      id: r.id,
      rating: r.rating,
      authorName: r.authorName,
      body: r.body,
      response: r.response,
      hidden: r.status !== "PUBLISHED",
      reported: r.reported,
      meta: [r.placeName, visitedText(r.visitedOn, language, t), reviewedService(r, language, t)]
        .filter(Boolean)
        .join(" · "),
    };
  });

  // The events to choose from: those the business lists, and the one the address names when it is not among them.
  const seen = new Set<string>();
  const options = [
    { id: "", label: t("evrev.filter.allEvents"), href: href({ eventId: "", cursor: undefined }) },
    ...eventList
      .filter((e) => !seen.has(e.id) && seen.add(e.id))
      .map((e) => ({ id: e.id, label: e.title, href: href({ eventId: e.id }) })),
  ];
  if (eventId && !seen.has(eventId)) {
    const named = (page.items as { eventTitle?: string }[]).find((r) => r.eventTitle);
    options.push({
      id: eventId,
      label: named?.eventTitle ?? t("evrev.untitled"),
      href: href({ eventId }),
    });
  }

  return (
    <>
      {header}
      {scopes.length > 1 ? (
        <nav
          aria-label={t("portal.reviews.title")}
          className="flex gap-1 overflow-x-auto border-b border-border"
        >
          {scopes.map((s) => (
            <Link
              key={s}
              href={href({ scope: s, eventId: "", unanswered: false, cursor: undefined })}
              aria-current={s === scope ? "page" : undefined}
              className={tabLinkClass(s === scope)}
            >
              {t(s === "events" ? "search.scope.events" : "search.scope.places")}
            </Link>
          ))}
        </nav>
      ) : null}
      {summary ? <p className="bv-type-title2">{summary}</p> : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <nav className="flex flex-wrap gap-2">
          <Link href={href({ unanswered: false })} className={chipLinkClass(!onlyUnanswered)}>
            {t("portal.reviews.all")}
          </Link>
          <Link href={href({ unanswered: true })} className={chipLinkClass(onlyUnanswered)}>
            {t("portal.reviews.unanswered")}
          </Link>
        </nav>
        {scope === "events" && options.length > 1 ? (
          <EventFilter label={t("evrev.filter.event")} options={options} value={eventId ?? ""} />
        ) : null}
      </div>
      {rows.length === 0 ? (
        <div className="flex max-w-prose flex-col gap-1 py-4">
          <p className="bv-type-body">
            {onlyUnanswered
              ? t("business-app-gaps2.reviews.unansweredEmpty")
              : t(scope === "events" ? "evrev.empty" : "portal.reviews.empty")}
          </p>
          {scope === "events" && !onlyUnanswered ? (
            <p className="bv-type-body text-fg-muted">{t("eventReviews.list.noneHint")}</p>
          ) : null}
        </div>
      ) : (
        <ul className={`${listClass} border-t-0`}>
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 py-6">
              <h2 className="bv-type-title2">{r.authorName ?? t("reviews.anonymous")}</h2>
              <StarRow rating={r.rating} language={language} />
              <p className="bv-type-caption text-fg-muted">{r.meta}</p>
              {r.body ? (
                <p className="bv-type-body max-w-prose whitespace-pre-line">{r.body}</p>
              ) : null}
              {r.response ? (
                <div className="flex max-w-prose flex-col gap-1 rounded-lg bg-surface px-4 py-3">
                  <p className="bv-type-label-strong">{t("portal.reviews.yourReply")}</p>
                  <p className="bv-type-body whitespace-pre-line text-fg-muted">
                    {r.response.body}
                  </p>
                </div>
              ) : null}
              {r.hidden ? (
                <p className="bv-type-label text-fg-muted">{t("portal.reviews.hiddenByStaff")}</p>
              ) : (
                <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
                  <ReplyForm
                    language={language}
                    orgId={orgId}
                    scope={scope}
                    reviewId={r.id}
                    current={r.response?.body}
                    labels={labels}
                  />
                  {r.reported ? (
                    <p className="bv-type-label inline-flex min-h-11 items-center text-fg-muted">
                      {t("portal.reviews.reported")}
                    </p>
                  ) : (
                    <ReportForm
                      language={language}
                      orgId={orgId}
                      scope={scope}
                      reviewId={r.id}
                      labels={labels}
                    />
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <Link
          href={href({ cursor: page.nextCursor })}
          className="bv-type-label inline-flex min-h-11 items-center self-start text-primary"
        >
          {t("portal.reviews.more")}
        </Link>
      ) : null}
    </>
  );
}
