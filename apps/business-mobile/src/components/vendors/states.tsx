import {
  Banner,
  EmptyState,
  Screen,
  SignInPanel,
  SkeletonRows,
  useApp,
} from "@beavent/native";
import { Stack } from "expo-router";
import type { ReactNode } from "react";

import { useAccess } from "@/access/provider";
import { ProblemState } from "@/components/problem-state";
import type { Remote, VendorWorkspace } from "@/hooks/use-vendor";
import type { VendorRights } from "@/logic/vendors";

/**
 * What a vendor screen shows instead of its content while the person's rights are unknown, or when they have none:
 * signed out (the sign-in panel), loading (skeleton), unreadable rights (retry), and permission denied (a business that
 * does not offer event services, or a role without the right this screen needs). `need` is the right the screen asks
 * for; null when the hub only needs any vendor right.
 */
export function Blocked({
  workspace,
  need,
  title,
}: {
  workspace: VendorWorkspace;
  need: keyof VendorRights | null;
  title: string;
}) {
  const { t } = useApp();
  const { reload } = useAccess();
  const head = <Stack.Screen options={{ title }} />;
  if (workspace.state === "signed-out")
    return (
      <Screen edges={[]}>
        {head}
        <SignInPanel />
      </Screen>
    );
  if (workspace.state === "loading")
    return (
      <Screen edges={[]}>
        {head}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (workspace.state === "error")
    return (
      <Screen edges={[]}>
        {head}
        <ProblemState
          title={t("error.generic")}
          body={t("vendorConsole.problem.body")}
          retryLabel={t("action.retry")}
          onRetry={reload}
        />
      </Screen>
    );
  // Ready but without the right this screen needs, or no business offers event services.
  void need;
  return (
    <Screen edges={[]}>
      {head}
      <EmptyState
        icon="lock"
        title={t("vendorConsole.denied.title")}
        body={t("vendorConsole.denied.body")}
      />
    </Screen>
  );
}

/** True when the screen may show its content: the business is known and the person holds the right. */
export function allowed(
  workspace: VendorWorkspace,
  need: keyof VendorRights | null,
): workspace is Extract<VendorWorkspace, { state: "ready" }> {
  return workspace.state === "ready" && (need === null || workspace.rights[need]);
}

/** Skeleton while loading, and the three ways a load can fail (offline, not allowed, server) with a retry. */
export function RemoteGate<T>({
  remote,
  reload,
  rows = 4,
  children,
}: {
  remote: Remote<T>;
  reload: () => void;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  const { t } = useApp();
  if (remote.state === "loading") return <SkeletonRows count={rows} />;
  if (remote.state === "ready") return <>{children(remote.data)}</>;
  if (remote.why === "offline")
    return (
      <EmptyState
        icon="wifiOff"
        title={t("vendorConsole.offline.title")}
        body={t("vendorConsole.offline.body")}
        action={{ label: t("action.retry"), onPress: reload }}
      />
    );
  if (remote.why === "forbidden")
    return <Banner tone="warning">{t("vendorConsole.denied.body")}</Banner>;
  return (
    <ProblemState
      title={t("error.generic")}
      body={t("vendorConsole.problem.body")}
      retryLabel={t("action.retry")}
      onRetry={reload}
    />
  );
}
