#!/usr/bin/env node
// Runs one scenario end to end: prepare data -> k6 (official Docker image) -> verify invariants -> PASS/FAIL.
//
//   node run.mjs search                      # local profile (20 users, 30 s)
//   node run.mjs onsale --vus 50 --duration 1m
//   node run.mjs pilot --profile staging     # the first real run; see README.md for what must be configured
//   node run.mjs search --reuse              # reuse .data/ from an earlier prepare
//   node run.mjs search --no-verify          # only k6
//
// Scenarios: search, availability, onsale, onsale-paid, webhooks, checkin, pilot.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import { profiles } from "./profiles.mjs";
import { assertSafeTarget, config, ROOT } from "./lib/env.mjs";
import { main as prepare } from "./prepare.mjs";
import { scrape } from "./lib/metrics.mjs";
import { verify } from "./verify.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    profile: { type: "string", default: "local" },
    vus: { type: "string" },
    duration: { type: "string" },
    reuse: { type: "boolean", default: false },
    "no-verify": { type: "boolean", default: false },
    "k6-arg": { type: "string", multiple: true },
    // sizes of the prepared data: they replace the profile's own (see prepare.mjs)
    businesses: { type: "string" },
    events: { type: "string" },
    capacity: { type: "string" },
    buyers: { type: "string" },
    orders: { type: "string" },
    tickets: { type: "string" },
    devices: { type: "string" },
    concurrency: { type: "string" },
  },
});
const scenario = positionals[0];
const profile = profiles[values.profile]?.[scenario];
if (!profile) {
  console.error(
    `usage: run.mjs <${Object.keys(profiles.local).join("|")}> [--profile local|staging] [--vus N] [--duration 30s] [--reuse] [--no-verify]`,
  );
  process.exit(2);
}
assertSafeTarget();
mkdirSync(`${ROOT}/.results`, { recursive: true });

/** The profile's prepare arguments with any size given on the command line replacing the profile's. */
function withSizes(args) {
  const out = [...args];
  for (const flag of [
    "businesses",
    "events",
    "capacity",
    "buyers",
    "orders",
    "tickets",
    "devices",
    "concurrency",
  ]) {
    if (values[flag] === undefined) continue;
    const at = out.indexOf(`--${flag}`);
    if (at >= 0) out[at + 1] = values[flag];
    else out.push(`--${flag}`, values[flag]);
  }
  return out;
}

const started = new Date();
if (!values.reuse || profile.data.some((name) => !existsSync(`${ROOT}/.data/${name}.json`))) {
  await prepare(withSizes(profile.prepare));
}
const vus = values.vus ?? profile.vus;
const duration = values.duration ?? profile.duration;
const script =
  {
    webhooks: "webhook-storm",
    checkin: "checkin-sync",
    pilot: "pilot-day",
    "onsale-paid": "onsale",
  }[scenario] ?? scenario;

console.log(
  `\n== k6 ${scenario} (${values.profile}): ${vus} users, ${duration}, ${config.apiFromK6} ==\n`,
);
const env = [
  "SPREAD_IPS",
  "ATTEMPTS",
  "PAY_RATE",
  "BATCH",
  "MAX_DURATION",
  "CONFIRM_WAIT_MS",
  "FORGED_SETTLE_SECONDS",
  "ONSALE_AT",
  "STORM_AT",
  "ONSALE_ITERATIONS",
  "STORM_ITERATIONS",
  "SETUP_TIMEOUT",
  "JUNK_NOTIFICATIONS",
  "WARMUP",
]
  .filter((name) => process.env[name] !== undefined)
  .flatMap((name) => ["-e", `${name}=${process.env[name]}`]);
const before = await scrape();
const loadBefore = os.loadavg()[0];
const k6Started = new Date();
const k6 = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "-i",
    ...(process.platform === "linux"
      ? [
          "--add-host=host.docker.internal:host-gateway",
          "--user",
          `${process.getuid()}:${process.getgid()}`,
        ]
      : []),
    "-v",
    `${ROOT}:/loadtest`,
    "-e",
    `API_URL=${config.apiFromK6}`,
    "-e",
    `ARIFPAY_STUB_URL=${config.stubFromK6}`,
    "-e",
    `VUS=${vus}`,
    "-e",
    `DURATION=${duration}`,
    ...env,
    config.k6Image,
    "run",
    "--no-usage-report",
    "--quiet",
    ...(values["k6-arg"] ?? []),
    `/loadtest/k6/${script}.js`,
  ],
  { stdio: "inherit" },
);
// k6 exits 99 when a threshold is crossed, other non-zero codes when the script could not run.
const thresholdsOk = k6.status === 0;
const machine = {
  model: os.cpus()[0]?.model,
  cores: os.cpus().length,
  memoryGb: Math.round(os.totalmem() / 2 ** 30),
  loadAverageBefore: Math.round(loadBefore * 10) / 10,
  loadAverageAfter: Math.round(os.loadavg()[0] * 10) / 10,
  os: `${os.type()} ${os.release()}`,
};
console.log(
  `\nmachine: ${machine.model}, ${machine.cores} cores, ${machine.memoryGb} GB, load average ${machine.loadAverageBefore} -> ${machine.loadAverageAfter} (the API, the database, k6 and every other process share it)`,
);
if (k6.status !== 0 && k6.status !== 99) {
  console.error(`k6 did not run to the end (exit ${k6.status}).`);
  process.exit(3);
}

let verdict = { ok: true, checks: [] };
if (!values["no-verify"]) {
  console.log(`\n== verify ${scenario} ==\n`);
  const summaryPath = `${ROOT}/.results/${scenario === "onsale-paid" ? "onsale" : scenario}.k6.json`;
  const k6Summary = existsSync(summaryPath)
    ? JSON.parse(readFileSync(summaryPath, "utf8"))
    : undefined;
  verdict = await verify(scenario, { startedAt: k6Started, k6Summary, before });
}
const ok = thresholdsOk && verdict.ok;
console.log(
  `\n${ok ? "PASS" : "FAIL"}: ${scenario} (${values.profile}) thresholds ${thresholdsOk ? "met" : "MISSED"}, invariants ${verdict.ok ? "hold" : "BROKEN"}`,
);
writeFileSync(
  `${ROOT}/.results/${scenario}.result.json`,
  JSON.stringify(
    {
      scenario,
      profile: values.profile,
      vus,
      duration,
      startedAt: started,
      thresholdsOk,
      invariants: verdict,
    },
    null,
    1,
  ),
);
process.exit(ok ? 0 : 1);
