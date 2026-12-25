/** The reviews while they load: a title, the filters and rows with the shape of reviews, not a spinner. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className={`${bar} h-10 w-1/3`} />
      <div className="flex gap-2">
        <div className={`${bar} h-10 w-20 rounded-full`} />
        <div className={`${bar} h-10 w-28 rounded-full`} />
      </div>
      <div className="flex flex-col divide-y divide-border border-y border-border">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-2 py-6">
            <div className={`${bar} h-5 w-1/4`} />
            <div className={`${bar} h-4 w-24`} />
            <div className={`${bar} h-4 w-1/2`} />
            <div className={`${bar} h-4 w-full max-w-prose`} />
          </div>
        ))}
      </div>
    </div>
  );
}
