// The sealing wrapper (docs/10 §2.3), with a fake cipher (Node's AES-256-GCM) because the real module is native.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { describe, it } from "node:test";

import { fromBase64, fromUtf8, toBase64, utf8 } from "../src/door/bytes.ts";
import {
  KEY_SECRET,
  SEALED_VERSION,
  UNREADABLE_PREFIX,
  sealedStorage,
  type BlobCipher,
} from "../src/door/sealed-storage.ts";
import { memoryStorage } from "./helpers.ts";

const ivs: string[] = [];
const cipher: BlobCipher = {
  newKey: async () => randomBytes(32),
  seal: async (key, plain, aad) => {
    const iv = randomBytes(12);
    ivs.push(Buffer.from(iv).toString("hex"));
    const c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(aad);
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return Uint8Array.from(Buffer.concat([iv, ct, c.getAuthTag()]));
  },
  open: async (key, sealed, aad) => {
    const buf = Buffer.from(sealed);
    const d = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    d.setAAD(aad);
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Uint8Array.from(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]));
  },
};

const scan = JSON.stringify({ clientScanId: "a1", status: "queued", note: "ምሳሌ ✓" });

describe("sealed storage", () => {
  it("writes version | IV | ciphertext | tag, never the plaintext, and reads it back", async () => {
    const inner = memoryStorage();
    const sealed = sealedStorage(inner, cipher);
    await sealed.writeBlob("scan-a1.json", scan);
    const raw = inner.blobs.get("scan-a1.json")!;
    // Neither the text nor its bytes appear (a 2-letter marker such as "a1" turns up in random base64 now and then).
    assert.ok(!raw.includes("clientScanId") && !raw.includes("queued"));
    assert.ok(!raw.includes(Buffer.from(scan).toString("base64").slice(0, 16)));
    const bytes = fromBase64(raw)!;
    assert.ok(!Buffer.from(bytes).includes(Buffer.from(scan)));
    assert.ok(!Buffer.from(bytes).includes(Buffer.from('"clientScanId":"a1"')));
    assert.equal(bytes[0], SEALED_VERSION);
    assert.equal(bytes.length, 1 + 12 + utf8(scan).length + 16);
    assert.equal(await sealed.readBlob("scan-a1.json"), scan);
    assert.equal(await sealed.readBlob("scan-missing.json"), null);
  });

  it("uses a random IV per write and one 256-bit key per install, kept in the keystore only", async () => {
    const inner = memoryStorage();
    const sealed = sealedStorage(inner, cipher);
    ivs.length = 0;
    await sealed.writeBlob("manifest.json", "{}");
    await sealed.writeBlob("manifest.json", "{}");
    assert.equal(new Set(ivs).size, 2);
    assert.equal(fromBase64(inner.secrets.get(KEY_SECRET)!)!.length, 32);
    // A second wrapper over the same keystore (the app restarted) reads what the first wrote.
    assert.equal(await sealedStorage(inner, cipher).readBlob("manifest.json"), "{}");
  });

  it("migrates an old plaintext file once and keeps it readable", async () => {
    const inner = memoryStorage();
    inner.blobs.set("scan-old.json", scan);
    const sealed = sealedStorage(inner, cipher);
    assert.equal(await sealed.readBlob("scan-old.json"), scan);
    assert.notEqual(inner.blobs.get("scan-old.json"), scan);
    assert.equal(await sealed.readBlob("scan-old.json"), scan);
  });

  it("keeps a plaintext file when the migration write fails", async () => {
    const inner = memoryStorage();
    inner.blobs.set("scan-old.json", scan);
    const failing = { ...inner, writeBlob: async () => Promise.reject(new Error("disk full")) };
    assert.equal(await sealedStorage(failing, cipher).readBlob("scan-old.json"), scan);
    assert.equal(inner.blobs.get("scan-old.json"), scan);
  });

  it("sets aside a file it cannot open (lost key, damage, a swapped file) and never deletes it", async () => {
    const inner = memoryStorage();
    const first = sealedStorage(inner, cipher);
    await first.writeBlob("scan-a1.json", scan);
    await first.writeBlob("scan-b2.json", scan);
    const asideNames: string[] = [];
    // A swapped file: the content of b2 under the name of a1 fails the name check.
    inner.blobs.set("scan-a1.json", inner.blobs.get("scan-b2.json")!);
    // Damage: flip a byte of the ciphertext.
    const damaged = fromBase64(inner.blobs.get("scan-b2.json")!)!;
    damaged[20] ^= 1;
    inner.blobs.set("scan-b2.json", toBase64(damaged));
    // Garbage and an unknown version.
    inner.blobs.set("scan-c3.json", "not a file");
    inner.blobs.set("scan-d4.json", toBase64(Uint8Array.of(9, ...new Uint8Array(40))));
    const sealed = sealedStorage(inner, cipher, (name) => asideNames.push(name));
    for (const name of ["scan-a1.json", "scan-b2.json", "scan-c3.json", "scan-d4.json"]) {
      assert.equal(await sealed.readBlob(name), null);
      assert.ok(inner.blobs.has(`${UNREADABLE_PREFIX}${name}`), name);
      assert.ok(!inner.blobs.has(name));
    }
    assert.equal(asideNames.length, 4);
    assert.deepEqual(await sealed.listBlobs("scan-"), []);
  });

  it("with a lost key, sets old sealed files aside and works with a new key", async () => {
    const inner = memoryStorage();
    await sealedStorage(inner, cipher).writeBlob("manifest.json", "{}");
    inner.secrets.delete(KEY_SECRET);
    const sealed = sealedStorage(inner, cipher);
    assert.equal(await sealed.readBlob("manifest.json"), null);
    assert.ok(inner.blobs.has("bad-manifest.json"));
    await sealed.writeBlob("manifest.json", '{"v":2}');
    assert.equal(await sealed.readBlob("manifest.json"), '{"v":2}');
  });

  it("fails a write, and reads nothing, while the key cannot be had; it is never plaintext", async () => {
    const inner = memoryStorage();
    const broken = { ...inner, getSecret: async () => Promise.reject(new Error("locked")) };
    const sealed = sealedStorage(broken, cipher);
    await assert.rejects(sealed.writeBlob("scan-a1.json", scan));
    assert.equal(inner.blobs.size, 0);
  });

  it("round-trips multi-byte text through the byte helpers", () => {
    const text = "ሰላም 😀 abc";
    assert.equal(fromUtf8(utf8(text)), text);
    assert.equal(fromUtf8(Uint8Array.of(0xc3)), null);
    assert.equal(toBase64(utf8("ab")), "YWI=");
  });
});
