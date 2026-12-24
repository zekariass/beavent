// The app's one offline cache, in the keystore (see offline-cache.ts).
import { keystore } from "../wallet/kv.ts";

import { OfflineCache } from "./offline-cache.ts";

export const offlineCache = new OfflineCache(keystore);
