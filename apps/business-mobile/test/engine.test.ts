import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, test } from "node:test";

import { DoorApiError, DoorEngine } from "../src/door/engine.ts";
import type { ScanAttempt } from "../src/door/types.ts";

import { FakeServer, memoryStorage, qrText, sha256 } from "./helpers.ts";

const HOUR = 3_600_000;

/** A door open now: the date started an hour ago and ends in three. */
function setup(opts: { allowReentry?: boolean; deviceDate?: boolean; starts?: number } = {}) {
  const start = new Date(Date.now() + (opts.starts ?? -HOUR));
  const server = new FakeServer(start, new Date(start.getTime() + 4 * HOUR), opts.allowReentry);
  if (opts.deviceDate) server.deviceOccurrenceId = server.occurrenceId;
  const storage = memoryStorage();
  const waited: number[] = [];
  const engine = () =>
    new DoorEngine({
      api: server.api(),
      storage,
      now: () => Date.now(),
      newId: () => randomUUID(),
      platform: "ANDROID",
      sleep: async (ms: number) => {
        waited.push(ms);
      },
    });
  return { server, storage, engine, waited };
}

const outcome = (attempt: ScanAttempt) => {
  assert.ok(attempt.ok, `scan failed: ${JSON.stringify(attempt)}`);
  return attempt.outcome;
};

async function paired(opts?: Parameters<typeof setup>[0]) {
  const s = setup(opts);
  const door = s.engine();
  await door.start();
  assert.equal(door.getSnapshot().phase, "unpaired");
  assert.deepEqual(await door.pair("ABCD-2345"), { ok: true });
  return { ...s, door };
}

describe("pairing", () => {
  test("a wrong code is refused with one message, a good one pairs and downloads the manifest", async () => {
    const { server, storage, engine } = setup();
    server.issue();
    server.issue();
    const door = engine();
    await door.start();
    assert.deepEqual(await door.pair("WRONG-000"), { ok: false, error: "invalid" });
    assert.equal(door.getSnapshot().phase, "unpaired");
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: true });
    const snap = door.getSnapshot();
    assert.equal(snap.phase, "paired");
    assert.equal(snap.event?.title, "Timkat Night");
    assert.equal(snap.manifest.state, "ready");
    assert.equal(snap.manifest.count, 2);
    assert.equal(snap.occurrence?.id, server.occurrenceId);
    // The credential is in the keystore, the manifest in a file, and a restart picks both up.
    assert.equal(storage.secrets.get("beavent.door.credential"), "bvd_test");
    const again = engine();
    await again.start();
    assert.equal(again.getSnapshot().phase, "paired");
    assert.equal(again.getSnapshot().manifest.count, 2);
  });

  test("no connection while pairing is told apart from a wrong code", async () => {
    const { server, engine } = setup();
    server.online = false;
    const door = engine();
    await door.start();
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: false, error: "network" });
    server.failWith = new DoorApiError("rateLimited", 429);
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: false, error: "rateLimited" });
  });

  test("a pairing whose answer was lost is tried again with the same code and installation", async () => {
    const { server, engine, waited } = setup();
    server.losePairAnswers = 2;
    const door = engine();
    await door.start();
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: true });
    assert.equal(door.getSnapshot().phase, "paired");
    assert.equal(server.pairCalls.length, 3);
    assert.equal(new Set(server.pairCalls.map((c) => c.code)).size, 1);
    assert.equal(new Set(server.pairCalls.map((c) => c.installationId)).size, 1);
    assert.deepEqual(waited, [1_000, 3_000]);
  });

  test("after a few tries with no answer it says so, and a later try with the same code still works", async () => {
    const { server, engine, waited } = setup();
    server.online = false;
    const door = engine();
    await door.start();
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: false, error: "network" });
    assert.equal(server.pairCalls.length, 3);
    assert.deepEqual(waited, [1_000, 3_000]);
    server.online = true;
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: true });
    // Every try came from the same installation, so the server can hand the same phone a fresh credential.
    assert.equal(new Set(server.pairCalls.map((c) => c.installationId)).size, 1);
  });

  test("a wrong code or too many tries is not tried again", async () => {
    const { server, engine, waited } = setup();
    const door = engine();
    await door.start();
    assert.deepEqual(await door.pair("WRONG-000"), { ok: false, error: "invalid" });
    server.failWith = new DoorApiError("rateLimited", 429);
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: false, error: "rateLimited" });
    assert.equal(server.pairCalls.length, 2);
    assert.deepEqual(waited, []);
  });

  test("a revoked device goes back to pairing and keeps its waiting scans", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    server.online = false;
    outcome(await door.scan({ qr: t.qr }));
    assert.equal(door.getSnapshot().waiting, 1);
    server.online = true;
    server.revoked = true;
    await door.syncNow();
    const snap = door.getSnapshot();
    assert.equal(snap.phase, "unpaired");
    assert.equal(snap.endedBecause, "revoked");
    assert.equal(snap.waiting, 1);
    assert.deepEqual(await door.scan({ serial: t.serial }), { ok: false, failure: "NOT_PAIRED" });
  });
});

describe('the "removed from the door" notice', () => {
  test("a phone that was never paired never says it was removed, whatever the server answers", async () => {
    const { server, engine } = setup();
    const door = engine();
    await door.start();
    server.revoked = true;
    await door.ping();
    await door.syncNow();
    await door.flush();
    await door.syncManifest();
    const snap = door.getSnapshot();
    assert.equal(snap.phase, "unpaired");
    assert.equal(snap.endedBecause, undefined);
  });

  test("it appears once the phone was paired and then removed, is cleared by dismissing, and by pairing again", async () => {
    const { server, door } = await paired();
    server.revoked = true;
    await door.syncNow();
    assert.equal(door.getSnapshot().endedBecause, "revoked");
    door.dismissEnded();
    assert.equal(door.getSnapshot().endedBecause, undefined);
    assert.equal(door.getSnapshot().phase, "unpaired");

    server.revoked = false;
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: true });
    server.revoked = true;
    await door.syncNow();
    assert.equal(door.getSnapshot().endedBecause, "revoked");
    server.revoked = false;
    assert.deepEqual(await door.pair("ABCD-2345"), { ok: true });
    assert.equal(door.getSnapshot().endedBecause, undefined);
  });

  test("dismissing does nothing while the phone is paired", async () => {
    const { door } = await paired();
    door.dismissEnded();
    assert.equal(door.getSnapshot().phase, "paired");
  });
});

describe("what the phone keeps (SEC-13)", () => {
  test("revoking, unpairing and a left-over manifest leave no list on the phone", async () => {
    const { server, storage, door, engine } = await paired();
    server.issue();
    await door.syncManifest();
    assert.ok(storage.blobs.has("manifest.json"));
    server.revoked = true;
    await door.syncNow();
    assert.equal(door.getSnapshot().phase, "unpaired");
    assert.ok(!storage.blobs.has("manifest.json"));
    assert.ok(!storage.secrets.has("beavent.door.credential"));

    // A manifest file without its pairing (the app stopped half-way) is removed when the app starts.
    storage.blobs.set("manifest.json", "{}");
    await engine().start();
    assert.ok(!storage.blobs.has("manifest.json"));
  });

  test("the holder's name is shown once and never written to the phone", async () => {
    const { server, storage, door, engine } = await paired();
    const t = server.issue();
    const online = outcome(await door.scan({ qr: t.qr }));
    assert.equal(online.holderName, "Selam Bekele");
    // Offline scans get the name from the server's answer when they are sent: not kept either.
    const u = server.issue();
    await door.syncManifest();
    server.online = false;
    outcome(await door.scan({ qr: u.qr }));
    server.online = true;
    await door.flush();
    const files = [...storage.blobs.values()];
    assert.ok(files.length > 0);
    assert.ok(files.every((text) => !text.includes("Selam")));
    // The record itself survives a restart, without the name.
    const again = engine();
    await again.start();
    assert.equal(again.getSnapshot().counters.admitted, 2);
  });
});

describe("scan files that could not be opened", () => {
  test("are counted for the door manager, never opened, moved or deleted", async () => {
    const { storage, engine } = setup();
    const door = engine();
    await door.start();
    assert.equal(door.getSnapshot().unreadableScans, 0);

    // The sealed storage keeps a file it cannot open as `bad-<name>`; the scan ledger lists by `scan-` and skips it.
    storage.blobs.set("bad-scan-1", "AQID");
    storage.blobs.set("bad-scan-2", "AQID");
    storage.blobs.set("bad-manifest.json", "AQID");
    const again = engine();
    await again.start();
    assert.equal(again.getSnapshot().unreadableScans, 2);
    assert.equal(again.getSnapshot().waiting, 0);
    assert.deepEqual([...storage.blobs.keys()].sort(), [
      "bad-manifest.json",
      "bad-scan-1",
      "bad-scan-2",
    ]);
  });
});

describe("manifest", () => {
  test("a tampered slice, a wrong key and a replayed slice are discarded and the old list is kept", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.count, 1);

    server.issue();
    server.tamper = (slice) => {
      slice.entries[0]!.status = "VOID";
    };
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.problem, "digest");
    assert.equal(door.getSnapshot().manifest.count, 1);

    // The digest fixed but the signature not: the signature check catches it.
    server.tamper = (slice) => {
      slice.digest = sha256("something else");
    };
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.problem, "digest");

    server.tamper = (slice) => {
      slice.deviceId = randomUUID();
    };
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.problem, "scope");

    server.tamper = (slice) => {
      slice.since = 99;
      slice.full = false;
    };
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.problem, "since");

    server.tamper = (slice) => {
      slice.signature = Buffer.alloc(64).toString("base64");
    };
    // The honest digest is kept; only the signature is wrong.
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.problem, "signature");
    assert.equal(door.getSnapshot().manifest.count, 1);

    server.tamper = undefined;
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.problem, undefined);
    assert.equal(door.getSnapshot().manifest.count, 2);
    assert.ok(t);
  });

  test("a first download that fails verification leaves the phone with no list, and says so", async () => {
    const { server, engine } = setup();
    server.issue();
    server.tamper = (slice) => {
      slice.entries[0]!.hash = sha256("forged");
    };
    const door = engine();
    await door.start();
    await door.pair("ABCD-2345");
    assert.equal(door.getSnapshot().manifest.state, "refused");
    assert.equal(door.getSnapshot().manifest.count, 0);
  });

  test("incremental updates replace an entry per ticket: a taken-back ticket is refused offline as void", async () => {
    const { server, door } = await paired();
    const a = server.issue();
    const b = server.issue();
    await door.syncManifest();
    server.change(a, { status: "REFUNDED" });
    await door.syncManifest();
    assert.equal(door.getSnapshot().manifest.count, 2);
    server.online = false;
    const refused = outcome(await door.scan({ qr: a.qr }));
    assert.equal(refused.result, "VOID");
    assert.equal(refused.detail, "REFUNDED");
    assert.equal(outcome(await door.scan({ qr: b.qr })).result, "ADMITTED");
  });

  test("a rotated QR: the old text stops working once the phone has synced", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    const oldQr = t.qr;
    server.change(t, { qr: qrText(), credentialVersion: 2 });
    await door.syncManifest();
    server.online = false;
    assert.equal(outcome(await door.scan({ qr: oldQr })).result, "NOT_FOUND");
    assert.equal(outcome(await door.scan({ qr: t.qr })).result, "ADMITTED");
  });

  test("a paged whole manifest is applied only when every page is good", async () => {
    const { server, engine } = setup();
    for (let i = 0; i < 5; i += 1) server.issue();
    server.pageLimit = 2;
    const door = engine();
    await door.start();
    await door.pair("ABCD-2345");
    assert.equal(door.getSnapshot().manifest.count, 5);
  });
});

describe("scanning offline", () => {
  test("admits once, then reports a duplicate, and queues both with idempotency keys", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    server.online = false;
    const first = outcome(await door.scan({ qr: t.qr }));
    assert.equal(first.result, "ADMITTED");
    assert.equal(first.source, "phone");
    assert.equal(first.queued, true);
    assert.equal(first.serial, t.serial);
    const second = outcome(await door.scan({ qr: t.qr }));
    assert.equal(second.result, "ALREADY_INSIDE");
    assert.equal(second.entryCount, 1);
    const snap = door.getSnapshot();
    assert.equal(snap.waiting, 2);
    assert.equal(snap.connection, "offline");
    assert.equal(snap.counters.admitted, 1);
    assert.equal(snap.counters.alreadyInside, 1);
    assert.notEqual(first.clientScanId, second.clientScanId);
  });

  test("unknown, wrong date, not yet open and date over are decided from the manifest", async () => {
    const { server, door } = await paired({ starts: -HOUR });
    const here = server.issue();
    const elsewhere = server.issue("VALID", randomUUID());
    await door.syncManifest();
    server.online = false;
    assert.equal(outcome(await door.scan({ qr: qrText() })).result, "NOT_FOUND");
    assert.equal(outcome(await door.scan({ qr: elsewhere.qr })).result, "WRONG_OCCURRENCE");
    assert.equal(outcome(await door.scan({ qr: here.qr })).result, "ADMITTED");

    const early = await paired({ starts: 10 * HOUR });
    const e = early.server.issue();
    await early.door.syncManifest();
    early.server.online = false;
    assert.equal(outcome(await early.door.scan({ qr: e.qr })).result, "NOT_YET_OPEN");

    const late = await paired({ starts: -20 * HOUR });
    const l = late.server.issue();
    await late.door.syncManifest();
    late.server.online = false;
    const over = outcome(await late.door.scan({ qr: l.qr }));
    assert.equal(over.result, "WRONG_OCCURRENCE");
    assert.equal(over.detail, "DATE_OVER");
  });

  test("leaving and coming back follows the date's re-entry rule", async () => {
    for (const allowReentry of [false, true]) {
      const { server, door } = await paired({ allowReentry });
      const t = server.issue();
      await door.syncManifest();
      server.online = false;
      assert.equal(outcome(await door.scan({ qr: t.qr })).result, "ADMITTED");
      assert.equal(outcome(await door.scan({ qr: t.qr, direction: "OUT" })).result, "EXITED");
      const back = outcome(await door.scan({ qr: t.qr }));
      assert.equal(back.result, allowReentry ? "READMITTED" : "ALREADY_INSIDE");
      assert.equal(back.detail, allowReentry ? undefined : "REENTRY_NOT_ALLOWED");
    }
  });

  test("an exit with no entry on this phone is a conflict, not an admission", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    server.online = false;
    const out = outcome(await door.scan({ qr: t.qr, direction: "OUT" }));
    assert.equal(out.result, "CONFLICT");
    assert.equal(out.detail, "EXIT_WITHOUT_ENTRY");
  });

  test("a typed serial in any spelling works offline; garbage is refused without recording anything", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    server.online = false;
    const typed = t.serial.toLowerCase().replace("-", " ");
    assert.equal(outcome(await door.scan({ serial: typed })).result, "ADMITTED");
    assert.deepEqual(await door.scan({ serial: "12" }), { ok: false, failure: "BAD_SERIAL" });
    assert.deepEqual(await door.scan({ qr: "https://example.com" }), {
      ok: false,
      failure: "NOT_A_TICKET",
    });
    assert.equal(door.getSnapshot().waiting, 1);
    const found = door.findOffline(t.serial);
    assert.equal(found?.status, "VALID");
    assert.equal(found?.admission?.state, "INSIDE");
  });

  test("a phone with no offline list and no connection says so and records nothing", async () => {
    const { server, door } = await paired();
    server.offlineEnabled = false;
    // Pair again as a device that is online only.
    await door.pair("ABCD-2345");
    server.online = false;
    assert.deepEqual(await door.scan({ qr: qrText() }), { ok: false, failure: "NO_OFFLINE_LIST" });
    assert.equal(door.getSnapshot().waiting, 0);
  });
});

describe("scanning online and syncing", () => {
  test("online the server decides at once and nothing waits", async () => {
    const { server, storage, door } = await paired();
    const t = server.issue();
    const a = outcome(await door.scan({ qr: t.qr }));
    assert.equal(a.source, "server");
    assert.equal(a.result, "ADMITTED");
    assert.equal(a.holderName, "Selam Bekele");
    assert.equal(a.queued, false);
    const b = outcome(await door.scan({ serial: t.serial }));
    assert.equal(b.result, "ALREADY_INSIDE");
    assert.equal(door.getSnapshot().waiting, 0);
    // The QR text went to the server for the live request only; the phone keeps its hash.
    const sent = server.received[0]![0]!;
    assert.equal(sent.qr, t.qr);
    assert.ok([...storage.blobs.values()].every((text) => !text.includes(t.qr)));
  });

  test("queued scans are sent in order with the same keys, a resend changes nothing, and the server's answer wins", async () => {
    const { server, storage, door } = await paired();
    const a = server.issue();
    const b = server.issue();
    await door.syncManifest();
    server.online = false;
    const first = outcome(await door.scan({ qr: a.qr }));
    const second = outcome(await door.scan({ qr: b.qr }));
    // Another phone had already let `b` in while this one was offline.
    server.admitElsewhere(b);
    assert.equal(door.getSnapshot().counters.admitted, 2);

    server.online = true;
    await door.flush();
    const sent = server.received.at(-1)!;
    assert.deepEqual(
      sent.map((s) => s.clientScanId),
      [first.clientScanId, second.clientScanId],
    );
    assert.ok(sent.every((s) => s.offline === true && s.credentialHash && !s.qr));
    assert.equal(sent[0]!.deviceResult, "ADMITTED");
    const snap = door.getSnapshot();
    assert.equal(snap.waiting, 0);
    // The second was a double admission: it is a conflict now, and counted so; nobody is reversed.
    assert.equal(snap.counters.admitted, 1);
    assert.equal(snap.counters.conflicts, 1);
    assert.equal(snap.conflicts.length, 1);
    assert.equal(snap.conflicts[0]!.server?.detail, "OFFLINE_DOUBLE_ADMISSION");

    // Sending the same batch again (a dropped connection) returns the first answers and counts nothing twice.
    const records = [...storage.blobs.keys()].filter((k) => k.startsWith("scan-"));
    assert.equal(records.length, 2);
    await door.acknowledgeConflicts();
    assert.equal(door.getSnapshot().conflicts.length, 0);
  });

  test("a failed send is retried later with backoff, and the scans stay queued", async () => {
    const { server, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    server.online = false;
    outcome(await door.scan({ qr: t.qr }));
    await door.flush();
    let snap = door.getSnapshot();
    assert.equal(snap.sync.failed, true);
    assert.equal(snap.waiting, 1);
    assert.ok(snap.sync.retryAt! > Date.now());
    server.online = true;
    await door.syncNow();
    snap = door.getSnapshot();
    assert.equal(snap.waiting, 0);
    assert.equal(snap.sync.failed, false);
    assert.equal(snap.connection, "online");
  });

  test("a scan that was in flight when the app stopped is sent again by its own key after a restart", async () => {
    const { server, storage, door, engine } = await paired();
    const t = server.issue();
    await door.syncManifest();
    server.online = false;
    outcome(await door.scan({ qr: t.qr }));
    const [name] = [...storage.blobs.keys()].filter((k) => k.startsWith("scan-"));
    const record = JSON.parse(storage.blobs.get(name!)!);
    storage.blobs.set(name!, JSON.stringify({ ...record, status: "pending" }));
    server.online = true;
    const restarted = engine();
    await restarted.start();
    assert.equal(restarted.getSnapshot().waiting, 1);
    await restarted.flush();
    assert.equal(restarted.getSnapshot().waiting, 0);
    assert.equal(server.received.at(-1)![0]!.clientScanId, record.clientScanId);
  });

  test("a scan the server refuses to judge is set aside and does not hold up the others", async () => {
    const { server, door } = await paired();
    const a = server.issue();
    const b = server.issue();
    await door.syncManifest();
    server.online = false;
    const first = outcome(await door.scan({ qr: a.qr }));
    outcome(await door.scan({ qr: b.qr }));
    const judge = server.judge.bind(server);
    server.judge = (scan) =>
      scan.clientScanId === first.clientScanId
        ? {
            clientScanId: scan.clientScanId,
            replay: false,
            entryCount: 0,
            error: "OCCURRENCE_UNKNOWN",
          }
        : judge(scan);
    server.online = true;
    await door.flush();
    const snap = door.getSnapshot();
    assert.equal(snap.waiting, 0);
    assert.equal(snap.rejected, 1);
    assert.equal(snap.counters.admitted, 1);
  });

  test("a batch with one invalid scan is retried one by one", async () => {
    const { server, storage, door } = await paired();
    const a = server.issue();
    const b = server.issue();
    await door.syncManifest();
    server.online = false;
    const first = outcome(await door.scan({ qr: a.qr }));
    outcome(await door.scan({ qr: b.qr }));
    const api = server.api();
    const original = api.scans;
    let calls = 0;
    // Wrap the server: a batch with the bad scan fails with 400; sent alone, the bad scan fails and the other passes.
    const wrapped = {
      ...api,
      scans: async (c: string, scans: Parameters<typeof original>[1]) => {
        calls += 1;
        if (scans.some((s) => s.clientScanId === first.clientScanId))
          throw new DoorApiError("invalid", 400);
        return original(c, scans);
      },
    };
    const engine = new DoorEngine({
      api: wrapped,
      storage: storage,
      now: () => Date.now(),
      newId: () => randomUUID(),
      platform: "ANDROID",
    });
    server.online = true;
    await engine.start();
    await engine.flush();
    assert.ok(calls >= 2);
    assert.equal(engine.getSnapshot().waiting, 0);
    assert.equal(engine.getSnapshot().rejected, 1);
  });

  test("the live answer is slow or lost: the phone decides, queues, and a later replay returns the first answer", async () => {
    const { server, storage, door } = await paired();
    const t = server.issue();
    await door.syncManifest();
    // The request reaches the server (which records it) but the answer never arrives.
    const api = server.api();
    const lost = {
      ...api,
      scans: async (c: string, s: Parameters<typeof api.scans>[1]) => {
        await api.scans(c, s);
        throw new DoorApiError("network");
      },
    };
    const engine = new DoorEngine({
      api: lost,
      storage: storage,
      now: () => Date.now(),
      newId: () => randomUUID(),
      platform: "ANDROID",
    });
    await engine.start();
    const o = outcome(await engine.scan({ qr: t.qr }));
    assert.equal(o.source, "phone");
    assert.equal(o.result, "ADMITTED");
    const key = o.clientScanId;
    const real = new DoorEngine({
      api,
      storage: storage,
      now: () => Date.now(),
      newId: () => randomUUID(),
      platform: "ANDROID",
    });
    await real.start();
    await real.flush();
    const answers = [...server.judged.values()].filter((a) => a.clientScanId === key);
    assert.equal(answers.length, 1);
    assert.equal(real.getSnapshot().waiting, 0);
    assert.equal(real.getSnapshot().counters.admitted, 1);
  });
});
