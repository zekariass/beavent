/** The directory and the lists while they load: a title, and rows or cards the shape of what comes. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <main aria-busy="true" className="bv-container flex flex-1 flex-col gap-6 py-8">
      <div className={`${bar} h-9 w-1/2`} />
      <div className={`${bar} h-5 w-2/3`} />
      <div className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-3">
            <div className={`${bar} aspect-[3/2] w-full`} />
            <div className={`${bar} h-5 w-2/3`} />
            <div className={`${bar} h-4 w-1/2`} />
          </div>
        ))}
      </div>
    </main>
  );
}
