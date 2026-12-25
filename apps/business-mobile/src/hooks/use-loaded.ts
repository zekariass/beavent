import { useEffect, useState } from "react";

/**
 * Loads something when the screen opens and whenever `reload` is called. `load` must be stable (wrap it in
 * `useCallback`); it returns the value, or null while it cannot run yet. The value is null until the first answer, and
 * again when `load` itself changes (another place, another language): an answer for something else is never shown.
 */
export function useLoaded<T>(load: () => Promise<T | null>): [T | null, () => void] {
  const [state, setState] = useState<{ load: typeof load; value: T | null }>({
    load,
    value: null,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void load().then((v) => {
      if (!cancelled && v !== null) setState({ load, value: v });
    });
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);
  return [state.load === load ? state.value : null, () => setAttempt((n) => n + 1)];
}
