/**
 * A vendor's cover or logo, or its first letter on a quiet surface when it has no picture (no stock imagery). `alt` is
 * what the picture shows when the vendor said so; an empty one marks it decorative (the name beside it says who).
 */
export function VendorImage({
  url,
  name,
  alt = "",
  className,
  eager = false,
}: {
  url?: string;
  name: string;
  alt?: string;
  className: string;
  eager?: boolean;
}) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- public CDN images already resized by the files pipeline
    <img
      src={url}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      className={`${className} bg-surface object-cover`}
    />
  ) : (
    <span
      aria-hidden="true"
      className={`${className} bv-type-display flex items-center justify-center bg-surface text-fg-subtle`}
    >
      {name.slice(0, 1)}
    </span>
  );
}
