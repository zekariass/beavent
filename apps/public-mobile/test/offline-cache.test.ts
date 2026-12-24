import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { OfflineCache } from "../src/lib/offline-cache.ts";
import type { KeyValue } from "../src/wallet/store.ts";

const memory = (): KeyValue & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
};

describe("the offline cache", () => {
  test("keeps a list with the time it was loaded", async () => {
    const cache = new OfflineCache(memory());
    assert.equal(await cache.read("appointments"), null);
    await cache.write("appointments", [{ id: "a" }], 1000);
    assert.deepEqual(await cache.read("appointments"), { savedAt: 1000, value: [{ id: "a" }] });
    assert.equal(await cache.read("saved"), null);
  });

  test("a damaged or older copy reads as nothing", async () => {
    const kv = memory();
    const cache = new OfflineCache(kv);
    kv.data.set("beavent.cache.saved", "{not json");
    assert.equal(await cache.read("saved"), null);
    kv.data.set("beavent.cache.saved", JSON.stringify({ v: 0, savedAt: 1, value: [] }));
    assert.equal(await cache.read("saved"), null);
  });

  test("a failing store loses the copy, not the screen", async () => {
    const broken: KeyValue = {
      get: async () => {
        throw new Error("keystore");
      },
      set: async () => {
        throw new Error("keystore");
      },
      remove: async () => {
        throw new Error("keystore");
      },
    };
    const cache = new OfflineCache(broken);
    await cache.write("saved", [], 1);
    assert.equal(await cache.read("saved"), null);
    await cache.clear();
  });

  test("signing out empties it", async () => {
    const kv = memory();
    const cache = new OfflineCache(kv);
    await cache.write("appointments", [1], 1);
    await cache.write("saved", [2], 1);
    await cache.clear();
    assert.equal(kv.data.size, 0);
  });
});
