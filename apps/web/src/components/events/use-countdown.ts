import { useEffect, useState } from "react";

/** The milliseconds until an instant, counting down each second (the server and first render say the full time). */
export function useCountdown(until: string | null | undefined): number {
  const end = until ? Date.parse(until) : NaN;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (Number.isNaN(end)) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [end]);
  if (Number.isNaN(end)) return 0;
  return now === null ? Number.POSITIVE_INFINITY : end - now;
}
