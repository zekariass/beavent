import { duration, elevation, layout, radius, size as sizes, space } from "@beavent/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useApp } from "../app-context";

import { Icon } from "./icon";
import { Text } from "./text";

export interface ToastOptions {
  /** One quiet action at the end, e.g. "Undo". It dismisses the toast. */
  action?: { label: string; onPress: () => void };
}

interface ToastState extends ToastOptions {
  id: number;
  message: string;
}

const ToastContext = createContext<{ show: (message: string, options?: ToastOptions) => void }>({
  show: () => undefined,
});

/**
 * Where the toast is drawn. The provider draws it over the whole app, but a native modal screen (a full-screen flow such as
 * booking or checkout) is a separate layer above that, which hides it. Such a screen mounts a `ToastHost`; the host that
 * mounted last (the screen on top) draws the toast.
 */
const HostContext = createContext<{
  toast: ToastState | null;
  dismiss: () => void;
  active: string | null;
  register: (id: string) => () => void;
}>({ toast: null, dismiss: () => undefined, active: null, register: () => () => undefined });

/**
 * Draws the toast inside the screen it is mounted in, so it shows above native modal screens. Put one at the end of the
 * content of every screen (for expo-router: `screenLayout` of the root `Stack`); it draws nothing while another screen
 * is on top of this one.
 */
export function ToastHost() {
  const id = useId();
  const { toast, dismiss, active, register } = useContext(HostContext);
  useEffect(() => register(id), [id, register]);
  return toast && active === id ? (
    <ToastView key={toast.id} toast={toast} onDismiss={dismiss} />
  ) : null;
}

/** Shows a success toast (Figma States › S-06): `const toast = useToast(); toast.show(t("..."))`. */
export function useToast() {
  return useContext(ToastContext);
}

/** Seconds on screen: longer when it carries an action, so the person can reach it. */
const SHOW_MS = 4000;
const SHOW_WITH_ACTION_MS = 7000;

/**
 * Toast host. Mounted once by `AppProvider`; screens call `useToast().show(message)` when something the person did has
 * finished and there is nowhere on the page to say so (moved, saved, sent). Inverse surface with a check, the message
 * and at most one action; it sits at the bottom inside the safe area, replaces the previous toast, goes by itself and is
 * announced to screen readers. Errors are not toasts: they stay on the page (Banner) until fixed.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const counter = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setToast(null);
  }, []);

  const show = useCallback(
    (message: string, options?: ToastOptions) => {
      if (timer.current) clearTimeout(timer.current);
      counter.current += 1;
      setToast({ id: counter.current, message, ...options });
      void AccessibilityInfo.announceForAccessibility(message);
      timer.current = setTimeout(dismiss, options?.action ? SHOW_WITH_ACTION_MS : SHOW_MS);
    },
    [dismiss],
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // The screens that draw the toast themselves (a stack, the last one is on top); with none, it is drawn here.
  const [hosts, setHosts] = useState<string[]>([]);
  const register = useCallback((id: string) => {
    setHosts((list) => [...list, id]);
    return () => setHosts((list) => list.filter((h) => h !== id));
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  const hostValue = useMemo(
    () => ({ toast, dismiss, active: hosts[hosts.length - 1] ?? null, register }),
    [toast, dismiss, hosts, register],
  );
  return (
    <ToastContext.Provider value={value}>
      <HostContext.Provider value={hostValue}>
        {children}
        {toast && hosts.length === 0 ? (
          <ToastView key={toast.id} toast={toast} onDismiss={dismiss} />
        ) : null}
      </HostContext.Provider>
    </ToastContext.Provider>
  );
}

function ToastView({ toast, onDismiss }: { toast: ToastState; onDismiss: () => void }) {
  const { colors } = useApp();
  const insets = useSafeAreaInsets();
  const { action } = toast;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        start: 0,
        end: 0,
        bottom: 0,
        paddingHorizontal: layout.gutter,
        paddingBottom: Math.max(insets.bottom, space[4]),
        alignItems: "center",
      }}
    >
      <Animated.View
        entering={FadeInDown.duration(duration.base).reduceMotion(ReduceMotion.System)}
        exiting={FadeOutDown.duration(duration.fast).reduceMotion(ReduceMotion.System)}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={{
          width: "100%",
          maxWidth: layout.maxContentWidth,
          minHeight: sizes.touchTarget + space[4],
          flexDirection: "row",
          alignItems: "center",
          gap: space[3],
          paddingStart: space[4],
          paddingEnd: action ? space[2] : space[4],
          paddingVertical: space[2],
          borderRadius: radius.lg,
          backgroundColor: colors.inverse,
          ...elevation.toast,
        }}
      >
        <Icon name="check" tone="textInverse" />
        <Text role="bodyStrong" tone="inverse" style={{ flex: 1 }}>
          {toast.message}
        </Text>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            hitSlop={space[2]}
            onPress={() => {
              onDismiss();
              action.onPress();
            }}
            style={{
              minHeight: sizes.touchTarget,
              minWidth: sizes.touchTarget,
              paddingHorizontal: space[3],
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text role="bodyStrong" tone="inverse">
              {action.label}
            </Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}
