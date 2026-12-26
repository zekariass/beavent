import { useCallback, useEffect, useRef, useState } from "react";

/** "2:05" for a wait in seconds. */
export const waitClock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** How many times in a row a wait ends in another wait before the person is told plainly (the API enforces the real limit). */
const MAX_WAITS = 2;

/**
 * The short wait before a new one-time code may be sent (a code went to the same number a moment ago). `begin(seconds)`
 * starts it and returns false when it has already ended in a refusal too many times (show the error then); `seconds` is
 * what is left, counting down once a second; `onElapsed` runs when it ends, to ask again. `clear` forgets earlier waits
 * (a code was sent).
 */
export function useResendWait(onElapsed: () => void) {
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const count = useRef(0);
  const elapsed = useRef(onElapsed);
  useEffect(() => {
    elapsed.current = onElapsed;
  });

  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) {
        clearInterval(timer);
        setUntil(null);
        elapsed.current();
      }
    }, 500);
    return () => clearInterval(timer);
  }, [until]);

  const begin = useCallback((seconds: number) => {
    if (count.current >= MAX_WAITS) return false;
    count.current += 1;
    const start = Date.now();
    setNow(start);
    setUntil(start + seconds * 1000);
    return true;
  }, []);
  const clear = useCallback(() => {
    count.current = 0;
    setUntil(null);
  }, []);

  return {
    waiting: until !== null,
    seconds: until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000)),
    begin,
    clear,
  };
}
