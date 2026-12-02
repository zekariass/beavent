/** The inbox while it loads: a title and rows with the shape of messages, not a spinner. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <div className="flex min-h-full flex-1 flex-col" aria-busy="true">
      <div className="mx-auto h-16 w-full max-w-6xl px-4 sm:px-6" />
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 pb-12 sm:px-6">
        <div className={`${bar} h-8 w-1/3`} />
        <div className="flex flex-col border-t border-border">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-2 border-b border-border py-4">
              <div className={`${bar} h-5 w-2/3`} />
              <div className={`${bar} h-4 w-full`} />
              <div className={`${bar} h-4 w-1/2`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
