/** The ticket while it loads: the title, the white panel for the code and the rows, not a spinner. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <div className="flex min-h-full flex-1 flex-col" aria-busy="true">
      <div className="bv-container h-16" />
      <div className="bv-column max-w-4xl flex flex-1 flex-col gap-6 py-6">
        <div className={`${bar} h-8 w-2/3`} />
        <div className={`${bar} h-5 w-1/2`} />
        <div className={`${bar} aspect-square w-full max-w-sm self-center`} />
        <div className="flex flex-col gap-2 border-y border-border py-3">
          <div className={`${bar} h-5 w-1/2`} />
          <div className={`${bar} h-5 w-3/4`} />
        </div>
      </div>
    </div>
  );
}
