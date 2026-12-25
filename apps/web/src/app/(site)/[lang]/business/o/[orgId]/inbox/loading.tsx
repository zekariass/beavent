/** The business inbox while it loads: a title and rows with the shape of messages, not a spinner. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className={`${bar} h-10 w-1/3`} />
      <div className="flex flex-col border-t border-border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2 border-b border-border px-3 py-4">
            <div className={`${bar} h-5 w-2/3`} />
            <div className={`${bar} h-4 w-full`} />
            <div className={`${bar} h-4 w-1/2`} />
          </div>
        ))}
      </div>
    </div>
  );
}
