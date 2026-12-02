// Availability for one location and one day (doc 03 §6: p95 < 300 ms). Single service, with the stylist chosen and
// "any stylist", one day or a week, over the next two weeks.
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import {
  API,
  DURATION,
  VUS,
  baseThresholds,
  http,
  json,
  note,
  params,
  pick,
  readData,
  summaryTo,
  trendStats,
} from "./common.js";

const data = new SharedArray("catalog", () => [readData("catalog")])[0];

export const options = {
  summaryTrendStats: trendStats,
  scenarios: {
    availability: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      exec: "availabilityFlow",
    },
  },
  thresholds: {
    ...baseThresholds,
    "http_req_duration{endpoint:availability_day}": ["p(95)<300"],
    "http_req_duration{endpoint:availability_week}": ["p(95)<300"],
  },
};

// The local date in Addis Ababa (UTC+3, no daylight saving), `plus` days from today.
function day(plus) {
  return new Date(Date.now() + 3 * 3600_000 + plus * 86_400_000).toISOString().slice(0, 10);
}

export function availabilityFlow() {
  const business = pick(data.businesses);
  const item = { variantId: pick(business.variantIds) };
  if (Math.random() < 0.5) item.staffId = business.staffId;
  const week = Math.random() < 0.2;
  const offset = Math.floor(Math.random() * 14);
  const from = day(offset);
  const to = week ? day(offset + 6) : from;
  const res = note(
    http.post(
      `${API}/v1/public/locations/${business.locationId}/availability`,
      JSON.stringify({ items: [item], from, to }),
      params(week ? "availability_week" : "availability_day"),
    ),
    [200],
  );
  check(res, { "has slots": (r) => Array.isArray((json(r) || {}).slots) });
  sleep(Math.random() * 0.5);
}

export default availabilityFlow;
export const handleSummary = (d) => summaryTo("availability", d);
