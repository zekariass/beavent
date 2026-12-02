// A mixed "pilot day": what the platform sees at the busiest hour of an opening week, all at once. Browsing (search and
// availability) is the bulk; in the middle a ticket on-sale opens, payments are confirmed through (stub) provider
// notifications, and gate devices upload scans. Every threshold of the single scenarios applies at the same time.
//
// VUS is the number of simultaneous browsing users; the other groups are fixed fractions of it (see README for the
// staging values and how the pilot numbers were derived).
import { searchFlow } from "./search.js";
import { availabilityFlow } from "./availability.js";
import { onsaleFlow } from "./onsale.js";
import { stormFlow, setup as stormSetup } from "./webhook-storm.js";
import { deviceFlow } from "./checkin-sync.js";
import { DURATION, VUS, baseThresholds, summaryTo, trendStats } from "./common.js";

const share = (fraction) => Math.max(1, Math.round(VUS * fraction));
const ONSALE_AT = __ENV.ONSALE_AT || "10s";
const STORM_AT = __ENV.STORM_AT || "15s";

export const options = {
  summaryTrendStats: trendStats,
  setupTimeout: __ENV.SETUP_TIMEOUT || "300s",
  scenarios: {
    search: { executor: "constant-vus", vus: share(0.5), duration: DURATION, exec: "searchFlow" },
    availability: {
      executor: "constant-vus",
      vus: share(0.25),
      duration: DURATION,
      exec: "availabilityFlow",
    },
    onsale: {
      executor: "shared-iterations",
      vus: share(0.5),
      iterations: Number(__ENV.ONSALE_ITERATIONS || 80),
      maxDuration: "5m",
      startTime: ONSALE_AT,
      exec: "onsaleFlow",
    },
    storm: {
      executor: "shared-iterations",
      vus: share(0.25),
      iterations: Number(__ENV.STORM_ITERATIONS || 40),
      maxDuration: "10m",
      startTime: STORM_AT,
      exec: "stormFlow",
    },
    doors: { executor: "constant-vus", vus: share(0.2), duration: DURATION, exec: "deviceFlow" },
  },
  thresholds: {
    ...baseThresholds,
    "http_req_duration{endpoint:search}": ["p(95)<400"],
    "http_req_duration{endpoint:search_suggest}": ["p(95)<400"],
    "http_req_duration{endpoint:search_pins}": ["p(95)<400"],
    "http_req_duration{endpoint:availability_day}": ["p(95)<300"],
    "http_req_duration{endpoint:availability_week}": ["p(95)<300"],
    checkout_reserve_ms: ["p(95)<250"],
    "http_req_duration{endpoint:quote}": ["p(95)<250"],
    "http_req_duration{endpoint:webhook}": ["p(95)<250"],
    confirm_after_webhook_ms: ["p(95)<5000"],
    storm_confirmations_missing: ["count==0"],
    "http_req_duration{endpoint:scan_online}": ["p(95)<150"],
    scan_sync_batch_ms: ["p(95)<1500"],
    replay_mismatches: ["count==0"],
  },
};

export { searchFlow, availabilityFlow, onsaleFlow, stormFlow, deviceFlow };
export const setup = stormSetup;
export const handleSummary = (d) => summaryTo("pilot", d);
