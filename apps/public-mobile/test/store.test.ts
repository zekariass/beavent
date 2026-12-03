import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { WalletEntry } from "../src/wallet/model.ts";
import { WalletStore } from "../src/wallet/store.ts";
import { NOW, memoryKeystore, qrText, ticket } from "./helpers.ts";

const entry = (): WalletEntry => {
  const { qrSecret: _q, ...rest } = ticket();
  return { ticket: rest, qrSecret: qrText(), checkedAt: NOW };
};

describe("the wallet store", () => {
  test("what is saved comes back, with the QR text and the time of the refresh", async () => {
    const kv = memoryKeystore();
    const store = new WalletStore(kv);
    assert.equal(await store.load(), null);
    const a = entry();
    const b = entry();
    await store.save([a, b], NOW);
    const loaded = await new WalletStore(kv).load();
    assert.equal(loaded?.savedAt, NOW);
    assert.deepEqual(loaded?.entries, [a, b]);
    assert.deepEqual(await store.get(a.ticket.id), a);
  });

  test("keys are the keystore's alphabet, the index holds no secret, and nothing is kept outside the keystore", async () => {
    const kv = memoryKeystore();
    const store = new WalletStore(kv);
    const a = entry();
    await store.save([a], NOW);
    for (const key of kv.data.keys()) assert.match(key, /^[A-Za-z0-9._-]+$/);
    assert.equal(kv.data.size, 2);
    assert.ok(!kv.data.get("beavent.wallet.index")!.includes(a.qrSecret!));
    assert.ok(kv.data.get(`beavent.wallet.t.${a.ticket.id}`)!.includes(a.qrSecret!));
  });

  test("a refresh drops the tickets that left the list, with their secrets", async () => {
    const kv = memoryKeystore();
    const store = new WalletStore(kv);
    const a = entry();
    const b = entry();
    await store.save([a, b], NOW);
    await store.save([b], NOW + 1000);
    assert.equal(await store.get(a.ticket.id), null);
    assert.ok(![...kv.data.values()].some((v) => v.includes(a.qrSecret!)));
    assert.equal((await store.load())?.entries.length, 1);
  });

  test("one ticket can be updated or forgotten without touching the rest", async () => {
    const store = new WalletStore(memoryKeystore());
    const a = entry();
    const b = entry();
    await store.save([a, b], NOW);
    const rotated = { ...a, qrSecret: qrText() };
    await store.saveOne(rotated, NOW + 5000);
    const loaded = await store.load();
    assert.equal(loaded?.savedAt, NOW, "the list's time is not moved by one pass");
    assert.deepEqual(
      loaded?.entries.map((e) => e.qrSecret),
      [rotated.qrSecret, b.qrSecret],
    );
    await store.forget(b.ticket.id);
    assert.deepEqual(
      (await store.load())?.entries.map((e) => e.ticket.id),
      [a.ticket.id],
    );
  });

  test("a ticket accepted from an offer is saved even before any list was", async () => {
    const store = new WalletStore(memoryKeystore());
    const a = entry();
    await store.saveOne(a, NOW);
    assert.deepEqual((await store.load())?.entries, [a]);
  });

  test("clearing removes every ticket, every secret and the index", async () => {
    const kv = memoryKeystore();
    const store = new WalletStore(kv);
    await store.save([entry(), entry(), entry()], NOW);
    await store.clear();
    assert.equal(kv.data.size, 0);
    assert.equal(await store.load(), null);
  });

  test("damaged or foreign data is skipped, never thrown", async () => {
    const kv = memoryKeystore();
    const store = new WalletStore(kv);
    const a = entry();
    const b = entry();
    await store.save([a, b], NOW);
    kv.data.set(`beavent.wallet.t.${a.ticket.id}`, "{not json");
    kv.data.set(`beavent.wallet.t.${b.ticket.id}`, JSON.stringify({ v: 99, e: b }));
    assert.deepEqual((await store.load())?.entries, []);
    kv.data.set("beavent.wallet.index", "garbage");
    assert.equal(await store.load(), null);
    assert.equal(await store.get("../../etc/passwd"), null);
  });

  test("overlapping writes do not lose each other", async () => {
    const store = new WalletStore(memoryKeystore());
    const entries = Array.from({ length: 8 }, entry);
    await Promise.all(entries.map((e) => store.saveOne(e, NOW)));
    assert.equal((await store.load())?.entries.length, 8);
  });
});
