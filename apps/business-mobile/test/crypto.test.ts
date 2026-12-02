import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign as nodeSign } from "node:crypto";
import { describe, test } from "node:test";

import { fromBase64, toHex, utf8 } from "../src/door/bytes.ts";
import { verifyEd25519 } from "../src/door/ed25519.ts";
import { sha256, sha256Hex, sha512 } from "../src/door/sha2.ts";

const hex = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));

describe("SHA-256 and SHA-512", () => {
  test("known vectors", () => {
    assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert.equal(
      sha256Hex("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(
      toHex(sha512(utf8("abc"))),
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
  });
  test("agree with Node's crypto on messages of every length around the block sizes", () => {
    for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 111, 112, 119, 120, 127, 128, 129, 1000]) {
      const message = randomBytes(length);
      assert.equal(toHex(sha256(message)), createHash("sha256").update(message).digest("hex"));
      assert.equal(toHex(sha512(message)), createHash("sha512").update(message).digest("hex"));
    }
  });
  test("hash a QR text as the backend does (UTF-8 of the whole text, lowercase hex)", () => {
    const qr = "BV1.3q2-7wHbaseexample";
    assert.equal(sha256Hex(qr), createHash("sha256").update(qr, "utf8").digest("hex"));
    assert.equal(sha256Hex("ሰላም"), createHash("sha256").update("ሰላም", "utf8").digest("hex"));
  });
});

describe("base64", () => {
  test("decodes standard and URL-safe text, with or without padding", () => {
    assert.deepEqual(fromBase64("aGVsbG8="), utf8("hello"));
    assert.deepEqual(fromBase64("aGVsbG8"), utf8("hello"));
    assert.deepEqual(fromBase64("-_8"), Uint8Array.from([0xfb, 0xff]));
    assert.equal(fromBase64("not base64!"), null);
  });
});

describe("Ed25519 verification", () => {
  // RFC 8032 §7.1 test vectors 1 and 2.
  const vectors = [
    {
      key: "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
      message: "",
      sig: "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
    },
    {
      key: "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
      message: "72",
      sig: "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
    },
  ];

  test("RFC 8032 vectors verify, and a changed message or signature does not", () => {
    for (const v of vectors) {
      const key = hex(v.key);
      const message = hex(v.message);
      const sig = hex(v.sig);
      assert.equal(verifyEd25519(key, message, sig), true);
      assert.equal(verifyEd25519(key, utf8("x"), sig), false);
      const bad = Uint8Array.from(sig);
      bad[10] = bad[10]! ^ 1;
      assert.equal(verifyEd25519(key, message, bad), false);
    }
  });

  test("signatures made by Node's crypto verify; tampering and the wrong key do not", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const raw = Uint8Array.from(Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url"));
    const other = generateKeyPairSync("ed25519").publicKey;
    const otherRaw = Uint8Array.from(Buffer.from(other.export({ format: "jwk" }).x!, "base64url"));
    for (let i = 0; i < 5; i += 1) {
      const message = randomBytes(10 + i * 97);
      const signature = Uint8Array.from(nodeSign(null, message, privateKey));
      assert.equal(verifyEd25519(raw, message, signature), true);
      assert.equal(verifyEd25519(otherRaw, message, signature), false);
      message[0] = message[0]! ^ 0x80;
      assert.equal(verifyEd25519(raw, message, signature), false);
    }
  });

  test("malformed keys and signatures are refused", () => {
    assert.equal(verifyEd25519(new Uint8Array(31), utf8("a"), new Uint8Array(64)), false);
    assert.equal(verifyEd25519(new Uint8Array(32), utf8("a"), new Uint8Array(63)), false);
    assert.equal(
      verifyEd25519(new Uint8Array(32).fill(0xff), utf8("a"), new Uint8Array(64)),
      false,
    );
  });
});
