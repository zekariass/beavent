// Encryption at rest for the door's two kinds of file (the manifest and the scan records), docs/10 §2.3, owner decision
// of 9 Dec 2026. This file writes no cryptography: it frames what a cipher module (AES-GCM, `expo-cipher.ts`) returns.
//
// A sealed file is the base64 of:  version byte (1) | IV (12, random per write) | ciphertext | tag (16).
// The file's name is bound in as additional authenticated data, so one file cannot be swapped for another.
// The key is random per install and lives in the keystore (`getSecret`), never in a file.
//
// Never lose a queued scan (an unsynced scan is a person at a door):
// - a file that is still plain JSON (written before this existed) is read as it is and sealed once;
// - a file that cannot be opened (the key was lost, the file is damaged) is not deleted: it is kept under `bad-<name>`
//   (which the scan ledger's prefix never lists) and `onUnreadable` is told; the reader sees "no file", so a manifest is
//   downloaded again and the rest of the scans still load;
// - if the key cannot be read or made, the plain wrapper is not used silently: a write fails (the engine already treats
//   a failed write as an error to show), a read gives "no file".
import { concat, fromBase64, fromUtf8, toBase64, utf8 } from "./bytes.ts";
import type { DoorStorage } from "./engine.ts";

/** AES-GCM over bytes. `seal` returns IV | ciphertext | tag with a fresh random 12-byte IV. */
export interface BlobCipher {
  newKey(): Promise<Uint8Array>;
  seal(key: Uint8Array, plain: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
  open(key: Uint8Array, sealed: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
}

export const SEALED_VERSION = 1;
export const IV_BYTES = 12;
export const TAG_BYTES = 16;
export const KEY_SECRET = "beavent.door.blobkey";
export const UNREADABLE_PREFIX = "bad-";
/** What a scan file that could not be opened is called after being set aside (`bad-scan-<id>`). Never listed as scans. */
export const UNREADABLE_SCAN_PREFIX = `${UNREADABLE_PREFIX}scan-`;

export function sealedStorage(
  inner: DoorStorage,
  cipher: BlobCipher,
  onUnreadable?: (name: string) => void,
): DoorStorage {
  let keyPromise: Promise<Uint8Array> | null = null;

  const loadKey = async (): Promise<Uint8Array> => {
    const stored = await inner.getSecret(KEY_SECRET);
    const bytes = stored ? fromBase64(stored) : null;
    if (bytes && bytes.length === 32) return bytes;
    const fresh = await cipher.newKey();
    await inner.setSecret(KEY_SECRET, toBase64(fresh));
    return fresh;
  };
  const key = () => {
    keyPromise ??= loadKey().catch((error) => {
      keyPromise = null;
      throw error;
    });
    return keyPromise;
  };

  const seal = async (name: string, text: string): Promise<string> => {
    const sealed = await cipher.seal(await key(), utf8(text), utf8(name));
    return toBase64(concat(Uint8Array.of(SEALED_VERSION), sealed));
  };

  const setAside = async (name: string, raw: string): Promise<void> => {
    try {
      await inner.writeBlob(`${UNREADABLE_PREFIX}${name}`, raw);
      await inner.removeBlob(name);
    } catch {
      // Could not move it: leave it where it is.
    }
    onUnreadable?.(name);
  };

  return {
    getSecret: inner.getSecret,
    setSecret: inner.setSecret,
    removeSecret: inner.removeSecret,
    removeBlob: inner.removeBlob,
    listBlobs: inner.listBlobs,
    writeBlob: async (name, text) => inner.writeBlob(name, await seal(name, text)),
    readBlob: async (name) => {
      const raw = await inner.readBlob(name);
      if (raw === null) return null;
      const trimmed = raw.trimStart();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        // Written before encryption: keep it readable, and seal it now. A failed rewrite changes nothing.
        try {
          await inner.writeBlob(name, await seal(name, raw));
        } catch {
          // Still plain; the next read tries again.
        }
        return raw;
      }
      const bytes = fromBase64(raw.trim());
      if (!bytes || bytes[0] !== SEALED_VERSION || bytes.length < 1 + IV_BYTES + TAG_BYTES) {
        await setAside(name, raw);
        return null;
      }
      try {
        const plain = await cipher.open(await key(), bytes.subarray(1), utf8(name));
        const text = fromUtf8(plain);
        if (text === null) throw new Error("not text");
        return text;
      } catch {
        await setAside(name, raw);
        return null;
      }
    },
  };
}
