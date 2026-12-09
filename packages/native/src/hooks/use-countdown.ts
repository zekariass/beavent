import { useEffect, useState } from "react";

/** The longest wait a code's "send again" button is held for on this phone, whatever the clock says. */
const MAX_SECONDS = 120;

/**
 * Whole seconds left until `target` (an ISO instant, such as a challenge's `resendAfter`), counting down once a second
 * and staying at 0 afterwards. The API enforces the real wait; this only tells the person how long it is, and is capped
 * so a phone with a wrong clock never keeps the button disabled for long.
 */
export function useSecondsUntil(target: string | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const tick = () => setNow(Date.now());
    // A new target (a new code was sent) starts from the clock now, not from the last tick.
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [target]);
  if (!target) return 0;
  return Math.min(MAX_SECONDS, Math.max(0, Math.ceil((Date.parse(target) - now) / 1000)));
}

/** 84 seconds as "1:24". */
export const clockText = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
