/** The ticket while it loads: the title, the white panel for the code and the rows, not a spinner. */
export default function Loading() {
  const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
  return (
    <div className="flex min-h-full flex-1 flex-col" aria-busy="true">
      <div className="mx-auto h-16 w-full max-w-6xl px-4 sm:px-6" />
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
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
