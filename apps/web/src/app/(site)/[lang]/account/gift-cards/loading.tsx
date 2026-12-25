/** Gift cards while they load: a title and the shape of two rows, not a spinner. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <div className="flex min-h-full flex-1 flex-col" aria-busy="true">
      <div className="bv-container h-16" />
      <div className="bv-column max-w-4xl flex flex-1 flex-col gap-8 pt-8 pb-12">
        <div className={`${bar} h-8 w-1/3`} />
        <div className="flex flex-col gap-3">
          <div className={`${bar} h-6 w-1/4`} />
          {[0, 1].map((i) => (
            <div key={i} className={`${bar} h-16 w-full`} />
          ))}
        </div>
      </div>
    </div>
  );
}
