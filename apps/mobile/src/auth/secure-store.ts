import * as SecureStore from "expo-secure-store";
import { File, FileMode, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { clearRetainedBiometricInstallation } from "./biometric-store";
import type { CredentialStore, StoredCredential } from "./types";

const KEY = "caseops.native.refresh.v1";
const options: SecureStore.SecureStoreOptions = {
  keychainService: "ai.caseops.native-session",
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const COURTROOM_CACHE_MASTER_KEY = "master-key-v1";
const courtroomCacheKeyOptions: SecureStore.SecureStoreOptions = {
  keychainService: "caseops.courtroom-cache.v1",
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const MARKER_NAME = "caseops-native-install-v1";
function markerDirectory() {
  return Paths.document ?? Paths.cache;
}
let initialization: Promise<string> | null = null;
export function initializeDeviceStore(): Promise<string> {
  initialization ??= initializeInstallation();
  return initialization;
}
export async function resetDeviceStoreBinding(): Promise<void> {
  initialization = null;
  await SecureStore.deleteItemAsync(KEY, options);
  await clearRetainedBiometricInstallation();
  await SecureStore.deleteItemAsync(
    COURTROOM_CACHE_MASTER_KEY,
    courtroomCacheKeyOptions,
  );
  for (const dir of [Paths.document, Paths.cache]) {
    if (!dir) continue;
    const file = new File(dir, MARKER_NAME);
    if (file.exists) {
      try {
        file.delete();
      } catch {
        // Best-effort cleanup of damaged install marker during explicit recovery.
      }
    }
  }
}
async function initializeInstallation(): Promise<string> {
  try {
    return await initializeInstallationInternal();
  } catch {
    throw new Error("Local device binding is unavailable.");
  }
}
async function readBoundedMarker(file: File): Promise<string> {
  const handle = file.open(FileMode.ReadOnly);
  let bytes: Uint8Array;
  try {
    bytes = await handle.readBytes(65);
  } finally {
    handle.close();
  }
  if (bytes.length > 64)
    throw new Error("Local device binding is unavailable.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Local device binding is unavailable.");
  }
}
async function initializeInstallationInternal(): Promise<string> {
  const primaryDir = markerDirectory();
  const installation = new File(primaryDir, MARKER_NAME);
  const legacyCache =
    Paths.document && Paths.cache && Paths.document !== Paths.cache
      ? new File(Paths.cache, MARKER_NAME)
      : null;
  // Migrate an existing marker out of volatile OS cache so Android "Clear cache"
  // or low-storage eviction does not wipe healthy sessions or biometric lock.
  if (!installation.exists && legacyCache?.exists) {
    const legacyMarker = await readBoundedMarker(legacyCache);
    if (
      legacyMarker === "1" ||
      (legacyMarker.length === 38 &&
        /^2:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(legacyMarker))
    ) {
      const id = legacyMarker === "1" ? randomUUID() : legacyMarker.slice(2);
      installation.create({ overwrite: false });
      try {
        installation.write(`2:${id}`);
      } catch (error) {
        try {
          installation.delete();
        } catch {
          // Best-effort cleanup of half-written marker.
        }
        throw error;
      }
      try {
        legacyCache.delete();
      } catch {
        // Non-fatal: primary marker is already persisted.
      }
      return id;
    }
  }
  // Keychain may survive reinstall. A missing app-owned marker invalidates it.
  if (!installation.exists) {
    await SecureStore.deleteItemAsync(KEY, options);
    await clearRetainedBiometricInstallation();
    await SecureStore.deleteItemAsync(
      COURTROOM_CACHE_MASTER_KEY,
      courtroomCacheKeyOptions,
    );
    installation.create({ overwrite: false });
    const id = randomUUID();
    try {
      installation.write(`2:${id}`);
    } catch (error) {
      try {
        installation.delete();
      } catch {
        // Avoid leaving an empty 0-byte marker that bricks future launches.
      }
      throw error;
    }
    return id;
  }
  const marker = await readBoundedMarker(installation);
  if (marker === "1") {
    const id = randomUUID();
    installation.write(`2:${id}`);
    return id;
  }
  if (
    marker.length !== 38 ||
    !/^2:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(marker)
  )
    throw new Error("Local device binding is unavailable.");
  return marker.slice(2);
}

export const credentialStore: CredentialStore = {
  async read() {
    const value = await SecureStore.getItemAsync(KEY, options);
    if (!value) return null;
    try {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || typeof parsed !== "object")
        throw new Error("Invalid credential.");
      const record = parsed as StoredCredential;
      if (
        typeof record.refreshToken !== "string" ||
        !record.refreshToken ||
        typeof record.sessionId !== "string" ||
        !record.sessionId
      )
        throw new Error("Invalid credential.");
      return record;
    } catch {
      await SecureStore.deleteItemAsync(KEY, options);
      return null;
    }
  },
  async write(credential) {
    await SecureStore.setItemAsync(KEY, JSON.stringify(credential), options);
  },
  async clear() {
    await SecureStore.deleteItemAsync(KEY, options);
  },
};
