// Where the door keeps things on the phone: the device credential in the keystore (expo-secure-store, like the
// session), the manifest and the scans in files in the app's private document folder (expo-file-system, one small file
// per scan so a write never rewrites the others). The web build, used for visual QA, uses localStorage for both.
import * as SecureStore from "expo-secure-store";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

import type { DoorStorage } from "./engine.ts";

const WEB = Platform.OS === "web";
const local = () => globalThis.localStorage;

function directory(): Directory {
  const dir = new Directory(Paths.document, "door");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export const doorStorage: DoorStorage = {
  getSecret: (key) =>
    WEB
      ? Promise.resolve(local()?.getItem(`secret:${key}`) ?? null)
      : SecureStore.getItemAsync(key),
  setSecret: (key, value) =>
    WEB
      ? Promise.resolve(local()?.setItem(`secret:${key}`, value))
      : SecureStore.setItemAsync(key, value),
  removeSecret: (key) =>
    WEB ? Promise.resolve(local()?.removeItem(`secret:${key}`)) : SecureStore.deleteItemAsync(key),
  readBlob: async (name) => {
    if (WEB) return local()?.getItem(`door:${name}`) ?? null;
    const file = new File(directory(), name);
    return file.exists ? await file.text() : null;
  },
  writeBlob: async (name, text) => {
    if (WEB) return local()?.setItem(`door:${name}`, text);
    const file = new File(directory(), name);
    if (!file.exists) file.create();
    await file.write(text);
  },
  removeBlob: async (name) => {
    if (WEB) return local()?.removeItem(`door:${name}`);
    const file = new File(directory(), name);
    if (file.exists) file.delete();
  },
  listBlobs: async (prefix) => {
    if (WEB) {
      const names: string[] = [];
      for (let i = 0; i < (local()?.length ?? 0); i += 1) {
        const key = local()!.key(i)!;
        if (key.startsWith(`door:${prefix}`)) names.push(key.slice("door:".length));
      }
      return names;
    }
    return directory()
      .list()
      .filter((entry): entry is File => entry instanceof File && entry.name.startsWith(prefix))
      .map((entry) => entry.name);
  },
};
