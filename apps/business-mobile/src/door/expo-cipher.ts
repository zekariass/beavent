// The real AES-GCM cipher: expo-crypto (Expo SDK 58, owner-approved 9 Dec 2026), 256-bit key, random 12-byte IV per
// seal, 16-byte tag, `combined` = IV | ciphertext | tag. Native: not run by the unit tests (they use a fake cipher).
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from "expo-crypto";

import type { BlobCipher } from "./sealed-storage.ts";

export const expoCipher: BlobCipher = {
  newKey: async () => (await AESEncryptionKey.generate(256)).bytes(),
  seal: async (key, plain, aad) => {
    const sealed = await aesEncryptAsync(plain, await AESEncryptionKey.import(key), {
      nonce: { length: 12 },
      tagLength: 16,
      additionalData: aad,
    });
    return sealed.combined("bytes");
  },
  open: async (key, sealed, aad) =>
    aesDecryptAsync(
      AESSealedData.fromCombined(sealed, { ivLength: 12, tagLength: 16 }),
      await AESEncryptionKey.import(key),
      { output: "bytes", additionalData: aad },
    ),
};
