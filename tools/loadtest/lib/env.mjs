// Settings shared by the Node tools (prepare, verify, run). Everything comes from environment variables so the same
// commands work against a local stack and a staging environment. See ../README.md.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
export const REPO = resolve(ROOT, "../..");

const env = process.env;

export const config = {
  /** The API under test, as the Node tools reach it. */
  api: (env.API_URL ?? "http://localhost:8080").replace(/\/$/, ""),
  /** The API as the k6 container reaches it (the host is `host.docker.internal` from inside Docker). */
  apiFromK6: (env.K6_API_URL ?? env.API_URL ?? "http://host.docker.internal:8080").replace(
    /\/$/,
    "",
  ),
  /** The stub payment provider (never a real provider), as Node and as k6 reach it. */
  stub: (env.ARIFPAY_STUB_URL ?? "http://localhost:8091").replace(/\/$/, ""),
  stubFromK6: (
    env.K6_ARIFPAY_STUB_URL ??
    env.ARIFPAY_STUB_URL ??
    "http://host.docker.internal:8091"
  ).replace(/\/$/, ""),
  /** One-time codes: the `log` SMS provider writes them to the API log (local, CI and staging with that provider). */
  apiLog: env.API_LOG ?? "",
  /** Scrape token of /actuator/prometheus (METRICS_TOKEN of the API); optional, used for server-side numbers. */
  metricsToken: env.METRICS_TOKEN ?? "",
  /** Database access for the invariants and a few set-up steps: standard libpq variables. */
  pg: {
    host: env.PGHOST ?? "localhost",
    port: env.PGPORT ?? "5433",
    user: env.PGUSER ?? "beavent",
    password: env.PGPASSWORD ?? "beavent",
    database: env.PGDATABASE ?? "beavent",
  },
  /** A token of a staff member who may list businesses (OPS_ADMIN) and approve events (MODERATOR), when no database. */
  adminToken: env.ADMIN_TOKEN ?? "",
  /** Marker in the name of everything the kit creates. */
  tag: env.LOADTEST_TAG ?? "LT",
  /** The k6 image, pinned to an exact version. */
  k6Image: env.K6_IMAGE ?? "grafana/k6:1.4.2",
};

/** Refuses to run against anything that looks like production. A guard, not a substitute for care. */
export function assertSafeTarget() {
  try {
    checkTarget();
  } catch (error) {
    console.error(`\n${error.message}\n`);
    process.exit(2);
  }
}

function checkTarget() {
  const text = `${config.api} ${config.stub} ${config.pg.host}`.toLowerCase();
  const local = /localhost|127\.0\.0\.1|host\.docker\.internal/.test(config.api);
  if (
    /(^|[./-])(prod|production|live)([./-]|$)/.test(text) &&
    env.LOADTEST_I_AM_SURE_THIS_IS_NOT_PRODUCTION !== "yes"
  ) {
    throw new Error(
      `Refusing to run: ${config.api} looks like production. Load tests run against local and staging only.`,
    );
  }
  if (!local && env.LOADTEST_TARGET_IS_STAGING !== "yes") {
    throw new Error(
      `${config.api} is not a local address. If it is a staging environment made for load tests, set LOADTEST_TARGET_IS_STAGING=yes.`,
    );
  }
}
