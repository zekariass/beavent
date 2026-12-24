// The API as the set-up code uses it: plain fetch with the repository's conventions (see tools/e2e/tests/seed.ts).
import { readFileSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { config } from "./env.mjs";

export class ApiError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path}: ${status} ${body}`);
    this.status = status;
  }
}

export async function api(method, path, body, token, headers = {}) {
  const response = await fetch(`${config.api}${path}`, {
    method,
    headers: {
      ...headers,
      "Content-Type": method === "PATCH" ? "application/merge-patch+json" : "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new ApiError(method, path, response.status, await response.text());
  return response.status === 204 ? null : response.json();
}

/** A random Ethiopian mobile number. `ending` forces the last four digits (the payment stub reads them). */
export function newPhone(ending) {
  const head = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
  return ending ? `+2519${head.slice(0, 4)}${ending}` : `+2519${head}`;
}

/**
 * Reads one-time codes from the API log (`SMS_PROVIDER=log`), incrementally: the file is read from where the last
 * read stopped, so a long log does not slow down thousands of sign-ins.
 */
class CodeReader {
  offset = 0;
  codes = new Map();
  pending = "";

  poll() {
    if (!config.apiLog)
      throw new Error(
        "Set API_LOG to the API log file (the `log` SMS provider writes codes there).",
      );
    const size = statSync(config.apiLog).size;
    if (size < this.offset) this.offset = 0; // the log was rotated
    if (size === this.offset) return;
    const fd = openSync(config.apiLog, "r");
    try {
      const buffer = Buffer.alloc(size - this.offset);
      readSync(fd, buffer, 0, buffer.length, this.offset);
      this.offset = size;
      const text = this.pending + buffer.toString("utf8");
      const lines = text.split("\n");
      this.pending = lines.pop() ?? "";
      for (const line of lines) {
        if (/https?:|ticket|order|receipt/i.test(line)) continue; // only sign-in codes matter here
        const match = /to (\S+)\] .*?\b(\d{6})\b/.exec(line);
        if (match) this.codes.set(match[1], match[2]);
      }
    } finally {
      closeSync(fd);
    }
  }

  async codeFor(destination, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      this.poll();
      const code = this.codes.get(destination);
      if (code) {
        this.codes.delete(destination);
        return code;
      }
      if (Date.now() > deadline) throw new Error(`No code for ${destination} in ${config.apiLog}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
const reader = new CodeReader();

/** Signs a new person in with a phone code; returns tokens. */
export async function signIn(clientApp = "WEB_MARKETPLACE", phone = newPhone()) {
  const challenge = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "SIGN_IN",
    clientApp,
    channel: "SMS",
  });
  const session = await api("POST", "/v1/auth/otp/verify", {
    challengeId: challenge.challengeId,
    code: await reader.codeFor(phone),
  });
  return { phone, token: session.accessToken, refreshToken: session.refreshToken };
}

/**
 * A short-lived step-up token for a signed-in person: a fresh code to their own phone, then the step-up call. Actions that
 * change money or platform settings ask for one. Codes for one number need 30 seconds between them (the caller waits).
 */
export async function stepUp(phone, token, clientApp = "MOBILE_APP") {
  const challenge = await api(
    "POST",
    "/v1/auth/otp/request",
    { phone, purpose: "STEP_UP", clientApp, channel: "SMS" },
    token,
  );
  const stepped = await api(
    "POST",
    "/v1/auth/step-up",
    { challengeId: challenge.challengeId, code: await reader.codeFor(phone) },
    token,
  );
  return stepped.accessToken;
}

/** Runs `worker(item)` over `items`, `concurrency` at a time; results keep the order of the items. */
export async function pool(items, concurrency, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function lane() {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane));
  return results;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export { readFileSync };
