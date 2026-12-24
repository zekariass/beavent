// The wallet's key-value store on the device: the platform keystore (Keychain / Android Keystore) through
// expo-secure-store, as the session tokens use. The web build, used for visual QA, uses localStorage.
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import { WalletStore, type KeyValue } from "./store.ts";

const WEB = Platform.OS === "web";

export const keystore: KeyValue = {
  get: (key) =>
    WEB
      ? Promise.resolve(globalThis.localStorage?.getItem(key) ?? null)
      : SecureStore.getItemAsync(key),
  set: (key, value) =>
    WEB
      ? Promise.resolve(globalThis.localStorage?.setItem(key, value))
      : SecureStore.setItemAsync(key, value),
  remove: (key) =>
    WEB
      ? Promise.resolve(globalThis.localStorage?.removeItem(key))
      : SecureStore.deleteItemAsync(key),
};

/** The one wallet store of the app. */
export const walletStore = new WalletStore(keystore);
