// Helpers shared by every scenario script. k6 runs these in its own JavaScript runtime (not Node).
import http from "k6/http";
import exec from "k6/execution";
import { Counter, Rate, Trend } from "k6/metrics";

// k6's own http_req_failed counts a 409 or 429 as a failure; here they are answers (a sold-out is not an error).
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 400, 409, 429));

export const API = (__ENV.API_URL || "http://host.docker.internal:8080").replace(/\/$/, "");
export const STUB = (__ENV.ARIFPAY_STUB_URL || "http://host.docker.internal:8091").replace(
  /\/$/,
  "",
);

/** Parameters with their defaults. VUS and DURATION are the knobs of the README; "staging" values are listed there. */
export const VUS = Number(__ENV.VUS || 20);
export const DURATION = __ENV.DURATION || "30s";

// What every scenario counts. A response is "unexpected" when its status is not one the scenario allows (a 5xx never is).
/** The statistics k6 keeps for every trend, so p99 appears in the summary. */
export const trendStats = ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"];

export const serverErrors = new Counter("server_errors");
export const unexpected = new Rate("unexpected_responses");

/** Reads a JSON data file written by prepare.mjs (init stage only). */
export function readData(name) {
  return JSON.parse(open(`/loadtest/.data/${name}.json`));
}

/**
 * The address the API will see for this virtual user. The API keys its per-address limits on the client address and
 * trusts X-Forwarded-For (server.forward-headers-strategy=framework), so one load generator behaves like many users.
 * Set SPREAD_IPS=0 to send from one address and see the limits answer 429. Behind a real edge proxy the edge replaces
 * the header: then run with raised limits or from several load generators (README).
 */
export function fakeIp(offset = 0) {
  const id = (exec.vu.idInTest || 1) + offset;
  return `10.${(id >> 16) & 255}.${(id >> 8) & 255}.${id & 255}`;
}

export function params(endpoint, extra = {}) {
  const headers = { "Content-Type": "application/json", ...(extra.headers || {}) };
  if (__ENV.SPREAD_IPS !== "0")
    headers["X-Forwarded-For"] = extra.ip || fakeIp(extra.ipOffset || 0);
  return { headers, tags: { endpoint, ...(extra.tags || {}) }, timeout: extra.timeout || "30s" };
}

export const auth = (token) => ({ Authorization: `Bearer ${token}` });

/** Records the response against the scenario's allowed statuses; returns the response for chaining. */
export function note(res, allowed = [200]) {
  if (res.status >= 500 || res.status === 0) serverErrors.add(1);
  unexpected.add(!allowed.includes(res.status));
  return res;
}

export function json(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

/** The pick of a list by a random number (k6's Math.random is fine for load shaping). */
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const between = (low, high) => low + Math.floor(Math.random() * (high - low + 1));

/** Thresholds every scenario shares: no server errors, no unexpected statuses. */
export const baseThresholds = {
  server_errors: ["count==0"],
  unexpected_responses: ["rate<0.001"],
};

/** A summary written as JSON next to the console output, for verify.mjs and the report. */
export function summaryTo(name, data) {
  const file = `/loadtest/.results/${name}.k6.json`;
  const lines = [];
  const m = data.metrics;
  const fmt = (v) => (v === undefined || v === null ? "-" : Math.round(v * 10) / 10);
  for (const key of Object.keys(m).sort()) {
    const v = m[key].values;
    if (v["p(95)"] !== undefined) {
      lines.push(
        `${key.padEnd(46)} p50=${fmt(v.med)}  p95=${fmt(v["p(95)"])}  p99=${fmt(v["p(99)"])}  max=${fmt(v.max)}  n=${v.count ?? "-"}`,
      );
    } else if (v.count !== undefined) {
      lines.push(
        `${key.padEnd(46)} count=${v.count}${v.rate !== undefined ? `  rate=${fmt(v.rate)}/s` : ""}`,
      );
    } else if (v.rate !== undefined) {
      lines.push(`${key.padEnd(46)} rate=${fmt(v.rate * 100)}%`);
    }
  }
  return {
    [file]: JSON.stringify(data, null, 1),
    stdout: `\n${name}: ${data.state.testRunDurationMs / 1000}s\n${lines.join("\n")}\n`,
  };
}

export { http, exec, Counter, Rate, Trend };
