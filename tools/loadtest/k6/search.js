// Marketplace search (doc 03 §6: p95 < 400 ms server time). A mix of text, category, map-window and "open now"
// queries, suggestions and the map pins, at a steady arrival rate per virtual user.
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import {
  API,
  DURATION,
  VUS,
  baseThresholds,
  between,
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
const NAMES = data.businesses.map((b) => b.name);
const WORDS = ["braids", "salon", "Box braids", "wash", "ሹሩባ", "ሳሎን", "concert", "hair"];

// Addis Ababa and surroundings (west, south, east, north), the way the map asks for a window.
const WINDOWS = [
  [38.7, 8.95, 38.82, 9.07],
  [38.74, 8.98, 38.78, 9.02],
  [38.6, 8.9, 38.95, 9.15],
];

export const options = {
  summaryTrendStats: trendStats,
  scenarios: {
    search: { executor: "constant-vus", vus: VUS, duration: DURATION, exec: "searchFlow" },
  },
  thresholds: {
    ...baseThresholds,
    "http_req_duration{endpoint:search}": ["p(95)<400"],
    "http_req_duration{endpoint:search_suggest}": ["p(95)<400"],
    "http_req_duration{endpoint:search_pins}": ["p(95)<400"],
  },
};

const BASE = `${API}/v1/public/search`;
const qs = (o) =>
  Object.entries(o)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");

export function searchFlow() {
  const roll = Math.random();
  let url;
  let endpoint = "search";
  if (roll < 0.3) url = `${BASE}?${qs({ q: pick(WORDS.concat(NAMES)) })}`;
  else if (roll < 0.5)
    url = `${BASE}?${qs({ category: pick(data.categories), sort: pick(["RECOMMENDED", "TOP_RATED", "LOWEST_PRICE", "NEWEST"]) })}`;
  else if (roll < 0.7) {
    const [w, s, e, n] = pick(WINDOWS);
    url = `${BASE}?${qs({ west: w, south: s, east: e, north: n, limit: 20 })}`;
  } else if (roll < 0.82)
    url = `${BASE}?${qs({ openNow: "true", lat: 9.0, lng: 38.76, radius: 8000 })}`;
  else if (roll < 0.9) url = `${BASE}?${qs({ kind: "EVENT" })}`;
  else if (roll < 0.95) {
    endpoint = "search_suggest";
    url = `${BASE}/suggestions?${qs({ q: pick(WORDS).slice(0, between(2, 4)) })}`;
  } else {
    endpoint = "search_pins";
    const [w, s, e, n] = pick(WINDOWS);
    url = `${BASE}/pins?${qs({ west: w, south: s, east: e, north: n })}`;
  }
  const res = note(http.get(url, params(endpoint)), [200]);
  check(res, { "answered with JSON": (r) => json(r) !== null });
  sleep(Math.random() * 0.5);
}

export default searchFlow;
export const handleSummary = (d) => summaryTo("search", d);
