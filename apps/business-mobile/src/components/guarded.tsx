import { StepUpSheet, useApp } from "@beavent/native";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

/** How a sensitive call ended: done, or it needs a fresh one-time code first, or it failed with a sentence to show. */
export type Attempt = { ok: true } | { ok: false; stepUp?: boolean; error?: string };

/**
 * An action that may ask for a fresh code (docs/03 §2.6): `run` makes the call; when the API answers `STEP_UP_REQUIRED`
 * the code sheet opens (`sheet`, render it once) and, once the code is right, the same call is made again. `busy` and
 * `error` are for the button and the banner next to it; `onDone` runs when the call went through.
 */
export function useGuarded(
  action: () => Promise<Attempt>,
  onDone: () => void,
  why: string,
): {
  run: () => Promise<void>;
  busy: boolean;
  error: string | null;
  /** The code sheet is open: the sheet that asked must stay hidden meanwhile (two modals cannot be open at once on iOS). */
  needsCode: boolean;
  sheet: ReactElement;
} {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  // The latest closures: the code sheet calls `run` after the screen rendered again.
  const latest = useRef({ action, onDone });
  useEffect(() => {
    latest.current = { action, onDone };
  });

  const run = useCallback(async () => {
    setBusy(true);
    setError(null);
    let result: Attempt;
    try {
      result = await latest.current.action();
    } catch {
      result = { ok: false, error: t("error.offline") };
    }
    setBusy(false);
    if (result.ok) latest.current.onDone();
    else if (result.stepUp) setNeedsCode(true);
    else setError(result.error ?? t("events.ops.error"));
  }, [t]);

  const sheet = (
    <StepUpSheet
      visible={needsCode}
      why={why}
      onClose={() => setNeedsCode(false)}
      onConfirmed={() => {
        setNeedsCode(false);
        void run();
      }}
    />
  );
  return { run, busy, error, needsCode, sheet };
}
