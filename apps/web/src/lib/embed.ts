/**
 * The embeddable booking widget (plan 8.6): which websites may frame it, how it talks to the page around it, and the
 * snippet a business pastes into its site.
 *
 * Decisions, in one place:
 * - A page may be framed by exactly the origins the business listed (`frame-ancestors`), nobody else; none listed (or
 *   the list cannot be read) means no framing at all. There is no wildcard and no "any https".
 * - The widget uses no cookies: it works inside a third-party frame where browsers block them.
 * - It tells the page around it only two things, `resize` and `booked` (the ticket widget says `purchased`), with
 *   `postMessage` to one explicit origin (a listed origin that is the frame's parent), never `*`. It listens to no
 *   messages at all.
 * - The ticket widget (`/embed/tickets/<organizer>/<event>`) follows the same rules, and an organizer's list governs
 *   only the events of that organizer: the event is read under the organizer's slug, so another organizer's event is
 *   simply not found there.
 */

/** The origins the widget accepts: https with a full host name, or plain http on localhost for testing. */
const HTTPS_ORIGIN =
  /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?$/;
const LOCAL_ORIGIN = /^http:\/\/localhost(?::[0-9]{1,5})?$/;

/** Whether this is exactly one origin the backend would have stored (checked again before it goes into a header). */
export function isOrigin(value: string): boolean {
  if (!HTTPS_ORIGIN.test(value) && !LOCAL_ORIGIN.test(value)) return false;
  const port = /:([0-9]{1,5})$/.exec(value)?.[1];
  return port === undefined || (Number(port) >= 1 && Number(port) <= 65535);
}

/** The origins of a list that are valid, in order, without duplicates; anything else is dropped (fail closed). */
export function cleanOrigins(list: readonly string[]): string[] {
  return [...new Set(list.filter(isOrigin))].slice(0, 10);
}

/**
 * The `Content-Security-Policy` of the widget page: only the listed origins may frame it. An empty list is
 * `frame-ancestors 'none'`: embedding denied. The base rules of the site stay.
 */
export function embedFramePolicy(origins: readonly string[]): string {
  const allowed = cleanOrigins(origins);
  return `frame-ancestors ${allowed.length > 0 ? allowed.join(" ") : "'none'"}; base-uri 'self'; object-src 'none'`;
}

export type EmbedColorMode = "AUTO" | "LIGHT" | "DARK";
export type EmbedLanguage = "am" | "en";

export const embedLanguage = (value: string | null | undefined): EmbedLanguage | null =>
  value === "am" || value === "en" ? value : null;

export const embedColorMode = (value: string | null | undefined): EmbedColorMode | null => {
  const upper = value?.toUpperCase();
  return upper === "AUTO" || upper === "LIGHT" || upper === "DARK" ? upper : null;
};

// --- the conversation with the page around the frame -----------------------------------------------------------

/** Every message carries these, so a page can tell ours from anything else. */
export const EMBED_SOURCE = "beavent-embed";

export type EmbedMessage =
  | { source: typeof EMBED_SOURCE; version: 1; type: "resize"; height: number }
  | {
      source: typeof EMBED_SOURCE;
      version: 1;
      type: "booked";
      /** CONFIRMED, REQUESTED (the business still has to accept) or PENDING_PAYMENT (a deposit is due). */
      status: string;
      reference: string;
    }
  | {
      source: typeof EMBED_SOURCE;
      version: 1;
      type: "purchased";
      /** CONFIRMED (free, or paid), PENDING_PAYMENT (the buyer is on the payment page). */
      status: string;
      /** The order number; no name, phone or ticket secret. */
      reference: string;
    };

/** The widget pages: `/embed/book/<business>/<location>` and `/embed/tickets/<organizer>/<event>`. */
const EMBED_PAGE = /^\/embed\/(?:book|tickets)\/([^/]+)\/[^/]+\/?$/;

/** The slug whose settings govern who may frame this path (a business, or an event's organizer); null for any other path. */
export function embedOwnerOf(pathname: string): string | null {
  const match = EMBED_PAGE.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/**
 * The one origin the widget may talk to: the frame's parent, and only when the business listed it. `ancestorOrigins`
 * (Chromium, Safari) is the parent itself; the referrer (the snippet asks for the origin only) is the fallback. Standing
 * alone, or framed by anyone else, there is no target and nothing is sent.
 */
export function parentOrigin(
  allowed: readonly string[],
  ancestorOrigins: readonly string[],
  referrer: string,
): string | null {
  const known = new Set(cleanOrigins(allowed));
  const parent = ancestorOrigins[0];
  if (parent !== undefined) return known.has(parent) ? parent : null;
  try {
    const origin = new URL(referrer).origin;
    return known.has(origin) ? origin : null;
  } catch {
    return null;
  }
}

// --- the snippet -------------------------------------------------------------------------------------------------

const attr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * The code a business pastes into its page: an iframe and a short script that sizes it. The script checks the sender
 * twice (the origin is ours, the window is this frame) before it believes a height, and only ever sets a number.
 */
export function embedSnippet(input: {
  /** Origin of this platform, for example `https://beavent.com`. */
  siteOrigin: string;
  /** `book` (default): the business and one of its places. `tickets`: the organizer and one of its events. */
  kind?: "book" | "tickets";
  business: string;
  /** The place's slug, or the event's slug for `tickets`. */
  location: string;
  language: EmbedLanguage | null;
  colorMode: EmbedColorMode;
  title: string;
}): string {
  const query = new URLSearchParams();
  if (input.language) query.set("lang", input.language);
  if (input.colorMode !== "AUTO") query.set("mode", input.colorMode.toLowerCase());
  const kind = input.kind ?? "book";
  const frameId = kind === "tickets" ? "beavent-tickets" : "beavent-booking";
  const src = `${input.siteOrigin}/embed/${kind}/${encodeURIComponent(input.business)}/${encodeURIComponent(input.location)}${
    query.size > 0 ? `?${query}` : ""
  }`;
  return `<iframe id="${frameId}" src="${attr(src)}" title="${attr(input.title)}"
  style="width:100%;height:640px;border:0" loading="lazy"
  referrerpolicy="origin"></iframe>
<script>
  window.addEventListener("message", function (e) {
    var f = document.getElementById(${JSON.stringify(frameId)});
    if (e.origin !== ${JSON.stringify(input.siteOrigin)} || !f || e.source !== f.contentWindow) return;
    var m = e.data;
    if (m && m.source === "beavent-embed" && m.type === "resize" && typeof m.height === "number")
      f.style.height = Math.max(320, Math.min(m.height, 4000)) + "px";
  });
</script>`;
}
