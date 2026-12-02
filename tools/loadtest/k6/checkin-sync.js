// Check-in sync: many devices at the gates of one event. Each virtual user is a paired device that uploads batches of
// scans it made offline (POST /v1/door/scans, `offline: true`, each device believing it admitted the ticket), scans
// single tickets online, and sometimes sends a whole batch again (a retry after a lost answer).
// Tickets are drawn from one shared pool, so the same ticket reaches several devices: the server must admit it once,
// flag the other devices' claims as conflicts and answer a replay with the first answer. `verify.mjs checkin` checks the
// database afterwards.
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import {
  API,
  Counter,
  Trend,
  baseThresholds,
  between,
  exec,
  http,
  json,
  note,
  params,
  pick,
  readData,
  summaryTo,
  trendStats,
} from "./common.js";

const data = new SharedArray("checkin", () => [readData("checkin")])[0];
const VUS = Number(__ENV.VUS || 20);
const DURATION = __ENV.DURATION || "30s";
const BATCH = Number(__ENV.BATCH || 40);

const uniqueScans = new Counter("scans_sent_unique");
const batchMs = new Trend("scan_sync_batch_ms", true);
const replayMismatch = new Counter("replay_mismatches");
const conflictsSeen = new Counter("conflicts_answered");

export const options = {
  summaryTrendStats: trendStats,
  scenarios: {
    devices: { executor: "constant-vus", vus: VUS, duration: DURATION, exec: "deviceFlow" },
  },
  thresholds: {
    ...baseThresholds,
    // doc 03 §6: online scan p95 < 150 ms
    "http_req_duration{endpoint:scan_online}": ["p(95)<150"],
    // a batch of BATCH offline scans decided one by one; no target in doc 03, so this is an assumption (README)
    scan_sync_batch_ms: ["p(95)<1500"],
    replay_mismatches: ["count==0"],
  },
};

function uuid() {
  const hex = () =>
    Math.floor(Math.random() * 0x10000)
      .toString(16)
      .padStart(4, "0");
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function scan(device, offline) {
  const known = Math.random() > 0.03;
  return {
    clientScanId: uuid(),
    credentialHash: known ? pick(data.hashes) : "0".repeat(64),
    scannedAt: new Date(Date.now() - (offline ? between(1, 600) * 1000 : 0)).toISOString(),
    direction: Math.random() < 0.04 ? "OUT" : "IN",
    gate: device.gate,
    offline,
    ...(offline ? { deviceResult: "ADMITTED" } : {}),
  };
}

const post = (device, scans, endpoint) =>
  note(
    http.post(
      `${API}/v1/door/scans`,
      JSON.stringify({ scans }),
      params(endpoint, {
        headers: { Authorization: `Device ${device.credential}` },
        ip: `10.55.${exec.vu.idInTest & 255}.1`,
      }),
    ),
    [200],
  );

export function deviceFlow() {
  const device = data.devices[(exec.vu.idInTest - 1) % data.devices.length];
  if (Math.random() < 0.3) {
    const one = scan(device, false);
    uniqueScans.add(1);
    const res = post(device, [one], "scan_online");
    check(res, { "one answer": (r) => ((json(r) || {}).results || []).length === 1 });
  } else {
    const batch = Array.from({ length: between(Math.floor(BATCH / 2), BATCH) }, () =>
      scan(device, true),
    );
    uniqueScans.add(batch.length);
    const first = post(device, batch, "scan_sync");
    batchMs.add(first.timings.duration);
    const answers = (json(first) || {}).results || [];
    check(first, { "an answer per scan": () => answers.length === batch.length });
    conflictsSeen.add(answers.filter((a) => a.result === "CONFLICT").length);
    if (Math.random() < 0.25) {
      // the answer was lost: the device sends the very same batch again
      const again = post(device, batch, "scan_sync_replay");
      const second = (json(again) || {}).results || [];
      const same =
        second.length === answers.length &&
        second.every((a, i) => a.result === answers[i].result && a.scanId === answers[i].scanId);
      if (!same) replayMismatch.add(1);
    }
  }
  sleep(Math.random() * 0.3);
}

export default deviceFlow;
export const handleSummary = (d) => summaryTo("checkin", d);
