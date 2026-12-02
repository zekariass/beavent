// Sizes and load per scenario. "local" is small enough for a laptop and proves the harness runs; "staging" is the
// first real run (assumptions are in README.md, "Where the numbers come from"). Any value can be overridden on the
// command line (--vus, --duration, --businesses ...).
export const profiles = {
  local: {
    search: {
      prepare: ["catalog", "--businesses", "20", "--events", "3"],
      data: ["catalog"],
      vus: 20,
      duration: "30s",
    },
    availability: {
      prepare: ["catalog", "--businesses", "20", "--events", "0"],
      data: ["catalog"],
      vus: 20,
      duration: "30s",
    },
    onsale: {
      prepare: ["onsale", "--capacity", "60", "--buyers", "150", "--concurrency", "8"],
      data: ["onsale"],
      vus: 20,
      duration: "30s",
    },
    "onsale-paid": {
      prepare: ["onsale", "--capacity", "60", "--buyers", "150", "--paid", "--concurrency", "8"],
      data: ["onsale"],
      vus: 20,
      duration: "30s",
      script: "onsale",
    },
    webhooks: {
      prepare: ["webhooks", "--orders", "60", "--concurrency", "8"],
      data: ["webhooks"],
      vus: 20,
      duration: "30s",
    },
    checkin: {
      prepare: ["checkin", "--tickets", "300", "--devices", "8", "--concurrency", "8"],
      data: ["checkin"],
      vus: 16,
      duration: "30s",
    },
    pilot: {
      prepare: ["pilot", "--businesses", "20"],
      data: ["catalog", "onsale", "checkin", "webhooks"],
      vus: 20,
      duration: "40s",
    },
  },
  staging: {
    search: {
      prepare: ["catalog", "--businesses", "300", "--events", "40", "--concurrency", "8"],
      data: ["catalog"],
      vus: 500,
      duration: "5m",
    },
    availability: {
      prepare: ["catalog", "--businesses", "300", "--events", "0", "--concurrency", "8"],
      data: ["catalog"],
      vus: 500,
      duration: "5m",
    },
    onsale: {
      prepare: ["onsale", "--capacity", "2000", "--buyers", "5000", "--concurrency", "16"],
      data: ["onsale"],
      vus: 300,
      duration: "5m",
    },
    "onsale-paid": {
      prepare: [
        "onsale",
        "--capacity",
        "2000",
        "--buyers",
        "5000",
        "--paid",
        "--concurrency",
        "16",
      ],
      data: ["onsale"],
      vus: 300,
      duration: "5m",
      script: "onsale",
    },
    webhooks: {
      prepare: ["webhooks", "--orders", "1500", "--concurrency", "16"],
      data: ["webhooks"],
      vus: 200,
      duration: "5m",
    },
    checkin: {
      prepare: ["checkin", "--tickets", "5000", "--devices", "30", "--concurrency", "16"],
      data: ["checkin"],
      vus: 100,
      duration: "5m",
    },
    pilot: {
      prepare: ["pilot", "--businesses", "300"],
      data: ["catalog", "onsale", "checkin", "webhooks"],
      vus: 500,
      duration: "5m",
    },
  },
};
