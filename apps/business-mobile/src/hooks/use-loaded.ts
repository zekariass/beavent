import { useEffect, useState } from "react";

/**
 * Loads something when the screen opens and whenever `reload` is called. `load` must be stable (wrap it in
 * `useCallback`); it returns the value, or null while it cannot run yet. The value is null until the first answer.
 */
export function useLoaded<T>(load: () => Promise<T | null>): [T | null, () => void] {
  const [value, setValue] = useState<T | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void load().then((v) => {
      if (!cancelled && v !== null) setValue(v);
    });
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);
  return [value, () => setAttempt((n) => n + 1)];
}
