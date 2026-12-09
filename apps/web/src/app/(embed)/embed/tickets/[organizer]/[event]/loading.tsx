import { bar } from "@/components/events/ui";

/** While the event and its tickets load: the shape of the page, not a spinner. */
export default function Loading() {
  return (
    <div
      className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-4"
      role="status"
      aria-busy="true"
    >
      <div className={`${bar} h-8 w-3/4`} />
      <div className={`${bar} h-5 w-1/2`} />
      <div className={`${bar} h-20 w-full`} />
      <div className={`${bar} h-20 w-full`} />
      <div className={`${bar} h-12 w-40`} />
    </div>
  );
}
