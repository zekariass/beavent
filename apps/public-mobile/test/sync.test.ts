import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { WalletStore } from "../src/wallet/store.ts";
import { mapLimit, syncOne, syncWallet } from "../src/wallet/sync.ts";
import type { Ticket } from "../src/wallet/model.ts";
import { DAY, NOW, fakeApi, memoryKeystore, qrText, ticket } from "./helpers.ts";

const withCode = (t: Ticket, qrSecret = qrText()): Ticket => ({ ...t, qrSecret });
const ok = <T>(value: T) => ({ ok: true as const, value });
const away = { at: new Date(NOW).toISOString(), toName: "Hana" };

function setup() {
  const kv = memoryKeystore();
  return { kv, store: new WalletStore(kv) };
}

describe("refreshing the wallet", () => {
  test("a first refresh saves every good ticket with its own QR text and the place of its event", async () => {
    const { store } = setup();
    const a = ticket();
    const b = ticket({}, 3 * DAY);
    const da = withCode(a);
    const db = withCode(b);
    const api = fakeApi({
      list: ok([a, b]),
      details: new Map([
        [a.id, ok(da)],
        [b.id, ok(db)],
      ]),
      place: ok({ name: "Fendika Cultural Center", landmark: "Behind the old post office" }),
    });
    const r = await syncWallet(api, store, NOW);
    assert.equal(r.status, "ok");
    const saved = await store.load();
    assert.equal(saved?.savedAt, NOW);
    assert.deepEqual(
      saved?.entries.map((e) => e.qrSecret),
      [da.qrSecret, db.qrSecret],
    );
    assert.equal(saved?.entries[0]?.place?.landmark, "Behind the old post office");
    assert.equal(api.calls.filter((c) => c === "place").length, 1, "one place for one event");
    // The list never carries a code; whatever the entry holds came from the detail.
    assert.ok(saved?.entries.every((e) => !("qrSecret" in e.ticket)));
  });

  test("offline: nothing changes and what is saved is returned", async () => {
    const { store } = setup();
    const a = ticket();
    await syncWallet(
      fakeApi({ list: ok([a]), details: new Map([[a.id, ok(withCode(a))]]) }),
      store,
      NOW,
    );
    const before = await store.load();
    const r = await syncWallet(fakeApi({ list: { ok: false, kind: "offline" } }), store, NOW + DAY);
    assert.equal(r.status, "offline");
    assert.deepEqual(r.snapshot, before);
    assert.deepEqual(await store.load(), before);
  });

  test("a ticket given away while the phone was offline loses its code on the next refresh", async () => {
    const { store, kv } = setup();
    const a = ticket();
    const old = qrText();
    await syncWallet(
      fakeApi({ list: ok([a]), details: new Map([[a.id, ok(withCode(a, old))]]) }),
      store,
      NOW,
    );
    assert.ok([...kv.data.values()].some((v) => v.includes(old)));
    const gone = { ...a, transferredAway: away };
    const api = fakeApi({ list: ok([gone]) });
    const r = await syncWallet(api, store, NOW + DAY);
    assert.equal(r.status, "ok");
    assert.equal(r.snapshot?.entries[0]?.qrSecret, undefined);
    assert.equal(r.snapshot?.entries[0]?.ticket.transferredAway?.toName, "Hana");
    assert.ok(
      ![...kv.data.values()].some((v) => v.includes(old)),
      "the old secret is gone from the keystore",
    );
    assert.ok(
      !api.calls.some((c) => c.startsWith("detail")),
      "no code is asked for a ticket that is not theirs",
    );
  });

  for (const status of ["REFUNDED", "CANCELLED", "VOID"] as const) {
    test(`a ticket that became ${status} loses its code on the next refresh`, async () => {
      const { store, kv } = setup();
      const a = ticket();
      const old = qrText();
      await syncWallet(
        fakeApi({ list: ok([a]), details: new Map([[a.id, ok(withCode(a, old))]]) }),
        store,
        NOW,
      );
      await syncWallet(fakeApi({ list: ok([{ ...a, status }]) }), store, NOW + DAY);
      const saved = await store.load();
      assert.equal(saved?.entries[0]?.ticket.status, status);
      assert.equal(saved?.entries[0]?.qrSecret, undefined);
      assert.ok(![...kv.data.values()].some((v) => v.includes(old)));
    });
  }

  test("the code is fetched again every time: a ticket that came back through a transfer has a new text", async () => {
    const { store } = setup();
    const a = ticket();
    await syncWallet(
      fakeApi({ list: ok([a]), details: new Map([[a.id, ok(withCode(a))]]) }),
      store,
      NOW,
    );
    const fresh = qrText();
    await syncWallet(
      fakeApi({ list: ok([a]), details: new Map([[a.id, ok(withCode(a, fresh))]]) }),
      store,
      NOW + 1000,
    );
    assert.equal((await store.load())?.entries[0]?.qrSecret, fresh);
  });

  test("a failed code fetch keeps the saved code, corrects the list, and keeps the old time", async () => {
    const { store } = setup();
    const a = ticket();
    const b = ticket({}, 4 * DAY);
    const kept = qrText();
    await syncWallet(
      fakeApi({
        list: ok([a, b]),
        details: new Map([
          [a.id, ok(withCode(a, kept))],
          [b.id, ok(withCode(b))],
        ]),
      }),
      store,
      NOW,
    );
    // Now b was voided and a's detail call fails (the connection dropped half way).
    const r = await syncWallet(
      fakeApi({ list: ok([a, { ...b, status: "VOID" }]) }),
      store,
      NOW + 2 * DAY,
    );
    assert.equal(r.status, "partial");
    assert.equal(r.snapshot?.savedAt, NOW, "not a complete refresh: the time does not move");
    assert.equal(r.snapshot?.entries[0]?.qrSecret, kept);
    assert.equal(r.snapshot?.entries[0]?.checkedAt, NOW);
    assert.equal(r.snapshot?.entries[1]?.ticket.status, "VOID");
    assert.equal(r.snapshot?.entries[1]?.qrSecret, undefined);
  });

  test("a ticket the server says is not theirs any more is dropped; one missing from the list is removed", async () => {
    const { store, kv } = setup();
    const a = ticket();
    const b = ticket({}, 4 * DAY);
    const secrets = [qrText(), qrText()];
    await syncWallet(
      fakeApi({
        list: ok([a, b]),
        details: new Map([
          [a.id, ok(withCode(a, secrets[0]))],
          [b.id, ok(withCode(b, secrets[1]))],
        ]),
      }),
      store,
      NOW,
    );
    await syncWallet(
      fakeApi({
        list: ok([a]),
        details: new Map([[a.id, { ok: false, kind: "notFound" }]]),
      }),
      store,
      NOW + 1000,
    );
    assert.deepEqual((await store.load())?.entries, []);
    assert.ok(![...kv.data.values()].some((v) => secrets.some((s) => v.includes(s))));
  });

  test("an unreachable place keeps the saved one", async () => {
    const { store } = setup();
    const a = ticket();
    const base = { list: ok([a]), details: new Map([[a.id, ok(withCode(a))]]) };
    await syncWallet(fakeApi({ ...base, place: ok({ name: "Fendika" }) }), store, NOW);
    await syncWallet(
      fakeApi({ ...base, place: { ok: false, kind: "offline" } }),
      store,
      NOW + 1000,
    );
    assert.equal((await store.load())?.entries[0]?.place?.name, "Fendika");
  });

  test("the details are asked a few at a time, not all at once", async () => {
    const { store } = setup();
    const tickets = Array.from({ length: 12 }, () => ticket());
    const api = fakeApi({
      list: ok(tickets),
      details: new Map(tickets.map((t) => [t.id, ok(withCode(t))])),
    });
    await syncWallet(api, store, NOW);
    assert.ok(api.maxParallel <= 4 && api.maxParallel >= 2, `parallel ${api.maxParallel}`);
    assert.equal((await store.load())?.entries.length, 12);
  });

  test("mapLimit keeps the order of its results", async () => {
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      await new Promise((r) => setTimeout(r, n));
      return n * 2;
    });
    assert.deepEqual(out, [10, 2, 8, 4, 6]);
  });
});

describe("refreshing one pass", () => {
  test("it saves the ticket, its code and its place", async () => {
    const { store } = setup();
    const a = ticket();
    const d = withCode(a);
    const r = await syncOne(
      fakeApi({ details: new Map([[a.id, ok(d)]]), place: ok({ name: "Fendika" }) }),
      store,
      a.id,
      NOW,
    );
    assert.equal(r.status, "ok");
    const saved = await store.get(a.id);
    assert.equal(saved?.qrSecret, d.qrSecret);
    assert.equal(saved?.place?.name, "Fendika");
    assert.equal(saved?.checkedAt, NOW);
  });

  test("offline it returns what is on the phone", async () => {
    const { store } = setup();
    const a = ticket();
    await syncOne(fakeApi({ details: new Map([[a.id, ok(withCode(a))]]) }), store, a.id, NOW);
    const r = await syncOne(fakeApi({}), store, a.id, NOW + DAY);
    assert.equal(r.status, "offline");
    assert.ok(r.status === "offline" && r.entry?.qrSecret);
  });

  test("given away since: the code is dropped; not theirs any more: the ticket is forgotten", async () => {
    const { store, kv } = setup();
    const a = ticket();
    const old = qrText();
    await syncOne(fakeApi({ details: new Map([[a.id, ok(withCode(a, old))]]) }), store, a.id, NOW);
    const r = await syncOne(
      fakeApi({ details: new Map([[a.id, ok({ ...a, transferredAway: away })]]) }),
      store,
      a.id,
      NOW + 1000,
    );
    assert.ok(r.status === "ok" && r.entry.qrSecret === undefined);
    assert.equal((await store.get(a.id))?.qrSecret, undefined);
    assert.ok(![...kv.data.values()].some((v) => v.includes(old)));
    const gone = await syncOne(
      fakeApi({ details: new Map([[a.id, { ok: false, kind: "notFound" }]]) }),
      store,
      a.id,
      NOW + 2000,
    );
    assert.equal(gone.status, "gone");
    assert.equal(await store.get(a.id), null);
  });
});
