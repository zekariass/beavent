// Server-side numbers from the API's own metrics (/actuator/prometheus, needs METRICS_TOKEN). The k6 numbers include
// the network and the load generator; these are the time the API itself measured, which is what doc 03 §6 means by
// "server time". Optional: without a token the report only has the client-side numbers.
import { config } from "./env.mjs";

export async function scrape() {
  if (!config.metricsToken) return undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`${config.api}/actuator/prometheus`, {
        headers: { Authorization: `Bearer ${config.metricsToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) return parse(await response.text());
    } catch {
      // try again: the API may be busy with the very load being measured
    }
  }
  return undefined;
}

/** { name: [{ labels, value }] } */
function parse(text) {
  const out = {};
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(.*)\})? (\S+)$/.exec(line);
    if (!match) continue;
    const labels = {};
    for (const part of (match[3] ?? "").matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g))
      labels[part[1]] = part[2];
    (out[match[1]] ??= []).push({ labels, value: Number(match[4]) });
  }
  return out;
}

const sumBy = (series, filter) =>
  (series ?? []).filter((s) => filter(s.labels)).reduce((total, s) => total + s.value, 0);

/**
 * Time the API measured for the requests of one route between two scrapes: how many, the mean, and the smallest
 * latency bound (the metric is a histogram with fixed buckets) that 95 % of them stayed under.
 */
export function serverTime(before, after, uri, method) {
  if (!before || !after) return undefined;
  const match = (l) => l.uri === uri && (!method || l.method === method);
  const delta = (name, extra = () => true) =>
    sumBy(after[name], (l) => match(l) && extra(l)) -
    sumBy(before[name], (l) => match(l) && extra(l));
  const count = delta("http_server_requests_seconds_count");
  if (count <= 0) return undefined;
  const sum = delta("http_server_requests_seconds_sum");
  const bounds = [
    ...new Set((after.http_server_requests_seconds_bucket ?? []).map((s) => s.labels.le)),
  ]
    .filter((le) => le !== "+Inf")
    .map(Number)
    .sort((a, b) => a - b);
  let p95;
  for (const bound of bounds) {
    const within = delta("http_server_requests_seconds_bucket", (l) => Number(l.le) === bound);
    if (within >= 0.95 * count) {
      p95 = bound;
      break;
    }
  }
  const errors = delta("http_server_requests_seconds_count", (l) => l.outcome === "SERVER_ERROR");
  return {
    count,
    meanMs: Math.round((sum / count) * 1000),
    p95UnderMs: p95 === undefined ? undefined : p95 * 1000,
    serverErrors: errors,
  };
}

/** A single gauge or counter, summed over its series. */
export const gauge = (snapshot, name, filter = () => true) =>
  snapshot ? sumBy(snapshot[name], filter) : undefined;
