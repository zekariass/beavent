"use client";

const secondaryButton =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-4 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** The widget's empty and error states: a title, a line, and one way on (open the page on the site, or try again). */
export function EmbedNotice({
  title,
  body,
  href,
  hrefLabel,
  retry,
}: {
  title: string;
  body: string;
  href?: string;
  hrefLabel?: string;
  retry?: string;
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-start gap-4 px-4 py-8">
      <h1 className="bv-type-title1 text-fg">{title}</h1>
      <p className="bv-type-body text-fg-muted">{body}</p>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
          {hrefLabel}
        </a>
      ) : null}
      {retry ? (
        <button type="button" className={secondaryButton} onClick={() => location.reload()}>
          {retry}
        </button>
      ) : null}
    </div>
  );
}
