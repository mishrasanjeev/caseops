import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import type { ResourceCacheAdapter } from "../application/useResource";

export const DEFAULT_COURTROOM_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

const CACHE_DIR_NAME = "caseops-courtroom-cache";
const KEYCHAIN_SERVICE = "caseops.courtroom-cache.v1";
const MASTER_KEY_NAME = "master-key-v1";
const MAX_ENTRY_BYTES = 256 * 1024;
const MAX_ENTRIES = 24;
const FORMAT_VERSION = 1;
const NONCE_BYTES = 16;
const MAC_BYTES = 32;
const KEY_BYTES = 32;
const HEADER_BYTES = 1 + NONCE_BYTES + MAC_BYTES;
const MAX_ENVELOPE_BYTES = HEADER_BYTES + MAX_ENTRY_BYTES;

const KEY_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainService: KEYCHAIN_SERVICE,
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const MAC_DOMAIN_BYTES = utf8Encoder.encode("caseops-courtroom-mac-v1");
const HEX_KEY_RE = /^[0-9a-f]{64}$/i;

type MemoryCacheEntry = {
  data: unknown;
  savedAt: number;
  expiresAt: number;
};

type DiskOrderMeta = {
  savedAt: number;
  seq: number;
};

const memoryCache = new Map<string, MemoryCacheEntry>();
const diskEntryOrder = new Map<string, DiskOrderMeta>();
let cachedMasterKey: Uint8Array | null = null;
let masterKeyLoad: Promise<Uint8Array | null> | null = null;
let keyStoreQueue: Promise<void> = Promise.resolve();
let cacheEpoch = 0;
let writeSeq = 0;

function enqueueKeyStoreOp<T>(task: () => Promise<T>): Promise<T> {
  const result = keyStoreQueue.then(task, task);
  keyStoreQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function isValidKeyPart(value: string): boolean {
  return typeof value === "string" && value.length > 0;
}

function memoryKey(scope: string, cacheKey: string): string {
  return `${scope}::${cacheKey}`;
}

function aadBytesFor(scope: string, cacheKey: string): Uint8Array {
  return utf8Encoder.encode(`${scope}\0${cacheKey}`);
}

function cacheDirectory(): Directory {
  return new Directory(Paths.cache, CACHE_DIR_NAME);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!HEX_KEY_RE.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(input: Uint8Array): Promise<Uint8Array> {
  const tight = new Uint8Array(input.byteLength);
  tight.set(input);
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, tight);
  return new Uint8Array(digest);
}

async function entryFileName(scope: string, cacheKey: string): Promise<string> {
  const digest = await sha256Bytes(aadBytesFor(scope, cacheKey));
  return `${bytesToHex(digest)}.enc`;
}

function fileNameFromUri(uri: string): string {
  const slash = uri.lastIndexOf("/");
  return slash >= 0 ? uri.slice(slash + 1) : uri;
}

function setMemoryEntry(
  memKey: string,
  entry: MemoryCacheEntry,
): void {
  memoryCache.delete(memKey);
  memoryCache.set(memKey, entry);
  while (memoryCache.size > MAX_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest === undefined) break;
    memoryCache.delete(oldest);
  }
}

async function loadMasterKey(
  createIfMissing: boolean,
  epoch: number,
): Promise<Uint8Array | null> {
  if (cacheEpoch !== epoch) return null;
  if (cachedMasterKey) return cachedMasterKey;

  if (masterKeyLoad) {
    const existing = await masterKeyLoad;
    if (cacheEpoch !== epoch) return null;
    if (existing || !createIfMissing) return existing;
  }

  const loadPromise = enqueueKeyStoreOp(async (): Promise<Uint8Array | null> => {
    if (cacheEpoch !== epoch) return null;
    if (cachedMasterKey) return cachedMasterKey;
    const stored = await SecureStore.getItemAsync(MASTER_KEY_NAME, KEY_OPTIONS);
    if (cacheEpoch !== epoch) return null;
    if (stored) {
      const parsed = hexToBytes(stored);
      if (parsed && parsed.length === KEY_BYTES) {
        cachedMasterKey = parsed;
        return parsed;
      }
    }
    if (!createIfMissing) return null;
    const generated = await Crypto.getRandomBytesAsync(KEY_BYTES);
    if (cacheEpoch !== epoch) return null;
    const keyBytes =
      generated instanceof Uint8Array
        ? new Uint8Array(generated)
        : new Uint8Array(generated);
    if (keyBytes.length !== KEY_BYTES) return null;
    await SecureStore.setItemAsync(
      MASTER_KEY_NAME,
      bytesToHex(keyBytes),
      KEY_OPTIONS,
    );
    if (cacheEpoch !== epoch) return null;
    cachedMasterKey = keyBytes;
    return keyBytes;
  });

  masterKeyLoad = loadPromise;
  try {
    return await loadPromise;
  } finally {
    if (masterKeyLoad === loadPromise) {
      masterKeyLoad = null;
    }
  }
}

async function xorKeystream(
  keyBytes: Uint8Array,
  nonceBytes: Uint8Array,
  input: Uint8Array,
): Promise<Uint8Array> {
  const output = new Uint8Array(input.length);
  const blockCount = Math.ceil(input.length / 32);
  for (let i = 0; i < blockCount; i++) {
    const blockInput = new Uint8Array(KEY_BYTES + NONCE_BYTES + 4);
    blockInput.set(keyBytes, 0);
    blockInput.set(nonceBytes, KEY_BYTES);
    blockInput[KEY_BYTES + NONCE_BYTES] = (i >>> 24) & 0xff;
    blockInput[KEY_BYTES + NONCE_BYTES + 1] = (i >>> 16) & 0xff;
    blockInput[KEY_BYTES + NONCE_BYTES + 2] = (i >>> 8) & 0xff;
    blockInput[KEY_BYTES + NONCE_BYTES + 3] = i & 0xff;
    const keystream = await sha256Bytes(blockInput);
    const offset = i * 32;
    const end = Math.min(offset + 32, input.length);
    for (let j = offset; j < end; j++) {
      output[j] = input[j] ^ keystream[j - offset];
    }
  }
  return output;
}

async function computeMac(
  keyBytes: Uint8Array,
  nonceBytes: Uint8Array,
  aadBytes: Uint8Array,
  ciphertextBytes: Uint8Array,
): Promise<Uint8Array> {
  return sha256Bytes(
    concatBytes(
      keyBytes,
      MAC_DOMAIN_BYTES,
      nonceBytes,
      aadBytes,
      ciphertextBytes,
    ),
  );
}

function safeDeleteFile(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // Best-effort removal of corrupt/expired cache files.
  }
}

function pruneDiskEntries(dir: Directory): void {
  try {
    if (!dir.exists) return;
    const files = dir
      .list()
      .filter(
        (entry): entry is File =>
          entry instanceof File && entry.uri.endsWith(".enc"),
      );
    if (files.length <= MAX_ENTRIES) return;
    const ranked = files.map((file) => {
      const name = fileNameFromUri(file.uri);
      const meta = diskEntryOrder.get(name);
      return {
        file,
        name,
        savedAt: meta ? meta.savedAt : -1,
        seq: meta ? meta.seq : -1,
      };
    });
    ranked.sort((a, b) =>
      a.savedAt !== b.savedAt ? a.savedAt - b.savedAt : a.seq - b.seq,
    );
    const excess = ranked.length - MAX_ENTRIES;
    for (let i = 0; i < excess; i++) {
      safeDeleteFile(ranked[i].file);
      diskEntryOrder.delete(ranked[i].name);
    }
  } catch {
    // Best-effort disk eviction.
  }
}

export function readCourtroomMemoryCache<T>(
  scope: string,
  cacheKey: string,
  now: () => number = Date.now,
): { data: T; savedAt: number } | null {
  if (!isValidKeyPart(scope) || !isValidKeyPart(cacheKey)) return null;
  const memKey = memoryKey(scope, cacheKey);
  const entry = memoryCache.get(memKey);
  if (!entry) return null;
  const currentNow = now();
  if (!Number.isFinite(entry.expiresAt) || entry.expiresAt <= currentNow) {
    memoryCache.delete(memKey);
    return null;
  }
  return { data: entry.data as T, savedAt: entry.savedAt };
}

export async function readCourtroomDiskCache<T>(
  scope: string,
  cacheKey: string,
  now: () => number = Date.now,
): Promise<{ data: T; savedAt: number } | null> {
  if (!isValidKeyPart(scope) || !isValidKeyPart(cacheKey)) return null;
  const epoch = cacheEpoch;
  const memKey = memoryKey(scope, cacheKey);
  let file: File | null = null;
  let fileName: string | null = null;

  try {
    const dir = cacheDirectory();
    if (!dir.exists) return null;
    fileName = await entryFileName(scope, cacheKey);
    if (cacheEpoch !== epoch) return null;
    file = new File(dir, fileName);
    if (!file.exists) return null;

    if (file.size <= HEADER_BYTES || file.size > MAX_ENVELOPE_BYTES) {
      safeDeleteFile(file);
      diskEntryOrder.delete(fileName);
      memoryCache.delete(memKey);
      return null;
    }

    const keyBytes = await loadMasterKey(false, epoch);
    if (!keyBytes || cacheEpoch !== epoch) {
      if (cacheEpoch === epoch) {
        safeDeleteFile(file);
        diskEntryOrder.delete(fileName);
        memoryCache.delete(memKey);
      }
      return null;
    }

    const raw = await file.bytes();
    if (cacheEpoch !== epoch) return null;
    const envelope = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (
      envelope.length <= HEADER_BYTES ||
      envelope.length > MAX_ENVELOPE_BYTES ||
      envelope[0] !== FORMAT_VERSION
    ) {
      safeDeleteFile(file);
      diskEntryOrder.delete(fileName);
      memoryCache.delete(memKey);
      return null;
    }

    const nonceBytes = envelope.slice(1, 1 + NONCE_BYTES);
    const storedMac = envelope.slice(1 + NONCE_BYTES, HEADER_BYTES);
    const ciphertextBytes = envelope.slice(HEADER_BYTES);
    const expectedMac = await computeMac(
      keyBytes,
      nonceBytes,
      aadBytesFor(scope, cacheKey),
      ciphertextBytes,
    );
    if (cacheEpoch !== epoch) return null;

    if (!constantTimeEqual(storedMac, expectedMac)) {
      safeDeleteFile(file);
      diskEntryOrder.delete(fileName);
      memoryCache.delete(memKey);
      return null;
    }

    const plaintextBytes = await xorKeystream(
      keyBytes,
      nonceBytes,
      ciphertextBytes,
    );
    if (cacheEpoch !== epoch) return null;

    const jsonText = utf8Decoder.decode(plaintextBytes);
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object") {
      safeDeleteFile(file);
      diskEntryOrder.delete(fileName);
      memoryCache.delete(memKey);
      return null;
    }

    const record = parsed as Record<string, unknown>;
    const savedAt = record.savedAt;
    const expiresAt = record.expiresAt;
    if (
      record.v !== FORMAT_VERSION ||
      typeof savedAt !== "number" ||
      !Number.isFinite(savedAt) ||
      typeof expiresAt !== "number" ||
      !Number.isFinite(expiresAt) ||
      !Object.prototype.hasOwnProperty.call(record, "data")
    ) {
      safeDeleteFile(file);
      diskEntryOrder.delete(fileName);
      memoryCache.delete(memKey);
      return null;
    }

    if (expiresAt <= now()) {
      safeDeleteFile(file);
      diskEntryOrder.delete(fileName);
      memoryCache.delete(memKey);
      return null;
    }

    if (cacheEpoch !== epoch) return null;
    setMemoryEntry(memKey, { data: record.data, savedAt, expiresAt });
    if (!diskEntryOrder.has(fileName)) {
      diskEntryOrder.set(fileName, { savedAt, seq: ++writeSeq });
    }
    return { data: record.data as T, savedAt };
  } catch {
    if (file && cacheEpoch === epoch) {
      safeDeleteFile(file);
    }
    if (fileName && cacheEpoch === epoch) {
      diskEntryOrder.delete(fileName);
    }
    if (cacheEpoch === epoch) {
      memoryCache.delete(memKey);
    }
    return null;
  }
}

export async function writeCourtroomCache(
  scope: string,
  cacheKey: string,
  data: unknown,
  ttlMs: number = DEFAULT_COURTROOM_CACHE_TTL_MS,
  now: () => number = Date.now,
): Promise<void> {
  if (!isValidKeyPart(scope) || !isValidKeyPart(cacheKey)) return;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    await evictCourtroomCacheEntry(scope, cacheKey);
    return;
  }

  const epoch = cacheEpoch;
  const savedAt = now();
  if (!Number.isFinite(savedAt)) return;
  const expiresAt = savedAt + ttlMs;

  let serialized: string;
  try {
    const encoded = JSON.stringify({
      v: FORMAT_VERSION,
      savedAt,
      expiresAt,
      data,
    });
    if (typeof encoded !== "string") return;
    serialized = encoded;
  } catch {
    return;
  }

  const plaintextBytes = utf8Encoder.encode(serialized);
  if (plaintextBytes.byteLength > MAX_ENTRY_BYTES) {
    await evictCourtroomCacheEntry(scope, cacheKey);
    return;
  }

  const memKey = memoryKey(scope, cacheKey);
  setMemoryEntry(memKey, { data, savedAt, expiresAt });

  let writtenFile: File | null = null;
  let fileName: string | null = null;
  try {
    const keyBytes = await loadMasterKey(true, epoch);
    if (!keyBytes || cacheEpoch !== epoch) return;

    const rawNonce = await Crypto.getRandomBytesAsync(NONCE_BYTES);
    if (cacheEpoch !== epoch) return;
    const nonceBytes =
      rawNonce instanceof Uint8Array
        ? new Uint8Array(rawNonce)
        : new Uint8Array(rawNonce);
    if (nonceBytes.length !== NONCE_BYTES) return;

    const ciphertextBytes = await xorKeystream(
      keyBytes,
      nonceBytes,
      plaintextBytes,
    );
    if (cacheEpoch !== epoch) return;

    const macBytes = await computeMac(
      keyBytes,
      nonceBytes,
      aadBytesFor(scope, cacheKey),
      ciphertextBytes,
    );
    if (cacheEpoch !== epoch) return;

    const envelope = new Uint8Array(HEADER_BYTES + ciphertextBytes.length);
    envelope[0] = FORMAT_VERSION;
    envelope.set(nonceBytes, 1);
    envelope.set(macBytes, 1 + NONCE_BYTES);
    envelope.set(ciphertextBytes, HEADER_BYTES);

    const dir = cacheDirectory();
    if (!dir.exists) {
      dir.create({ idempotent: true, intermediates: true });
    }
    fileName = await entryFileName(scope, cacheKey);
    if (cacheEpoch !== epoch) return;

    writtenFile = new File(dir, fileName);
    if (!writtenFile.exists) {
      writtenFile.create({ overwrite: true });
    }
    await writtenFile.write(envelope);

    if (cacheEpoch !== epoch) {
      safeDeleteFile(writtenFile);
      return;
    }

    diskEntryOrder.set(fileName, { savedAt, seq: ++writeSeq });
    pruneDiskEntries(dir);
  } catch {
    if (writtenFile && cacheEpoch === epoch) {
      safeDeleteFile(writtenFile);
    }
    if (fileName && cacheEpoch === epoch) {
      diskEntryOrder.delete(fileName);
    }
  }
}

export async function evictCourtroomCacheEntry(
  scope: string,
  cacheKey: string,
): Promise<void> {
  if (!isValidKeyPart(scope) || !isValidKeyPart(cacheKey)) return;
  memoryCache.delete(memoryKey(scope, cacheKey));
  try {
    const dir = cacheDirectory();
    if (!dir.exists) return;
    const fileName = await entryFileName(scope, cacheKey);
    diskEntryOrder.delete(fileName);
    const file = new File(dir, fileName);
    safeDeleteFile(file);
  } catch {
    // Best-effort eviction.
  }
}

export async function purgeCourtroomCache(): Promise<void> {
  cacheEpoch += 1;
  memoryCache.clear();
  diskEntryOrder.clear();
  cachedMasterKey = null;
  masterKeyLoad = null;

  try {
    const dir = cacheDirectory();
    if (dir.exists) {
      try {
        dir.delete();
      } catch {
        // Fallback: remove individual files if directory removal fails.
        for (const entry of dir.list()) {
          if (entry instanceof File) {
            safeDeleteFile(entry);
          }
        }
      }
    }
  } catch {
    // Best-effort purge when cache storage is unavailable.
  }

  await enqueueKeyStoreOp(async () => {
    try {
      await SecureStore.deleteItemAsync(MASTER_KEY_NAME, KEY_OPTIONS);
    } catch {
      // Best-effort purge when SecureStore is unavailable.
    }
  });
}

export function createCourtroomResourceCache<T>(
  scope: string,
  cacheKey: string,
  options?: {
    ttlMs?: number;
    validate?: (raw: unknown) => T;
    now?: () => number;
  },
): ResourceCacheAdapter<T> {
  const ttlMs = options?.ttlMs ?? DEFAULT_COURTROOM_CACHE_TTL_MS;
  const now = options?.now;
  return {
    readMemory: () => readCourtroomMemoryCache<T>(scope, cacheKey, now),
    readDisk: () => readCourtroomDiskCache<T>(scope, cacheKey, now),
    write: (data: T) => writeCourtroomCache(scope, cacheKey, data, ttlMs, now),
    evict: () => evictCourtroomCacheEntry(scope, cacheKey),
    validate: options?.validate,
  };
}
