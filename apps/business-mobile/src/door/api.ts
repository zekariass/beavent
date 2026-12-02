// The real door API: the typed client with the device credential instead of a person's token.
import { createApiClient, randomId, type ApiClient } from "@beavent/api-client";

import { DoorApiError, type DoorApi } from "./engine.ts";

/** Sorts a response or an exception into the kinds of failure the engine reacts to. */
function failure(status: number): DoorApiError {
  if (status === 401) return new DoorApiError("unauthorized", status);
  if (status === 403) return new DoorApiError("forbidden", status);
  if (status === 404) return new DoorApiError("notFound", status);
  if (status === 429) return new DoorApiError("rateLimited", status);
  if (status >= 500) return new DoorApiError("server", status);
  return new DoorApiError("invalid", status);
}

async function call<T>(request: Promise<{ data?: T; response: Response }>): Promise<T> {
  let result: { data?: T; response: Response };
  try {
    result = await request;
  } catch {
    throw new DoorApiError("network");
  }
  if (result.data === undefined) throw failure(result.response.status);
  return result.data;
}

/** A client for `baseUrl`; each call names the credential, and `timeoutMs` ends a call that has no answer. */
export function createDoorApi(baseUrl: string, getLanguage?: () => string): DoorApi {
  const client = (credential: string | undefined, timeoutMs: number): ApiClient =>
    createApiClient({
      baseUrl,
      getLanguage,
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          if (credential) request.headers.set("Authorization", `Device ${credential}`);
          return await fetch(request, { signal: controller.signal });
        } finally {
          clearTimeout(timer);
        }
      },
    });
  return {
    pair: (body) => call(client(undefined, 15_000).POST("/v1/door/pair", { body })),
    device: (credential) => call(client(credential, 10_000).GET("/v1/door/device")),
    key: (credential) => call(client(credential, 10_000).GET("/v1/door/manifest/key")),
    manifest: (credential, since, limit) =>
      call(
        client(credential, 60_000).GET("/v1/door/manifest", {
          params: { query: { since, limit } },
        }),
      ),
    counters: (credential) => call(client(credential, 8_000).GET("/v1/door/counters")),
    scans: (credential, scans, timeoutMs = 30_000) =>
      call(client(credential, timeoutMs).POST("/v1/door/scans", { body: { scans } })),
  };
}

export { randomId };
