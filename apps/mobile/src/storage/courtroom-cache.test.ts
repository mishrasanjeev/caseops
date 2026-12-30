import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

function joinUri(base: string, name: string): string {
  return `${String(base).replace(/\/+$/, "")}/${String(name).replace(/^\/+/, "")}`;
}

function createHarness() {
  const secureMap = new Map<string, string>();
  const secureCalls: {
    op: "get" | "set" | "delete";
    key: string;
    options: any;
  }[] = [];
  const fsFiles = new Map<string, Uint8Array>();
  const fsDirs = new Set<string>(["file:///mock-cache"]);
  let failSecureGet = false;
  let failSecureSet = false;
  let failSecureDelete = false;
  let failDirDelete = false;
  let failFileWrite = false;
  let beforeCryptoDigest: (() => Promise<void> | void) | null = null;
  let beforeSecureDelete: (() => Promise<void> | void) | null = null;
  let beforeSecureSet: (() => Promise<void> | void) | null = null;

  class MockDirectory {
    uri: string;
    constructor(base: string | MockDirectory, ...segments: string[]) {
      let uri = typeof base === "string" ? base : base.uri;
      for (const seg of segments) uri = joinUri(uri, seg);
      this.uri = uri.replace(/\/+$/, "");
    }
    get exists() {
      return fsDirs.has(this.uri);
    }
    create() {
      fsDirs.add(this.uri);
    }
    delete() {
      if (failDirDelete) throw new Error("Directory delete blocked");
      fsDirs.delete(this.uri);
      const prefix = `${this.uri}/`;
      for (const key of [...fsFiles.keys()]) {
        if (key.startsWith(prefix)) fsFiles.delete(key);
      }
      for (const key of [...fsDirs]) {
        if (key.startsWith(prefix)) fsDirs.delete(key);
      }
    }
    list() {
      const prefix = `${this.uri}/`;
      const out: (MockFile | MockDirectory)[] = [];
      for (const uri of fsFiles.keys()) {
        if (uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/")) {
          out.push(new MockFile(uri));
        }
      }
      for (const uri of fsDirs) {
        if (uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/")) {
          out.push(new MockDirectory(uri));
        }
      }
      return out;
    }
  }

  class MockFile {
    uri: string;
    constructor(base: string | MockDirectory, ...segments: string[]) {
      let uri = typeof base === "string" ? base : base.uri;
      for (const seg of segments) uri = joinUri(uri, seg);
      this.uri = uri;
    }
    get exists() {
      return fsFiles.has(this.uri);
    }
    get size() {
      return fsFiles.get(this.uri)?.length ?? 0;
    }
    create() {
      fsFiles.set(this.uri, new Uint8Array(0));
    }
    async write(content: string | Uint8Array) {
      if (failFileWrite) throw new Error("Disk full");
      const bytes =
        content instanceof Uint8Array
          ? new Uint8Array(content)
          : new TextEncoder().encode(content);
      fsFiles.set(this.uri, bytes);
    }
    async bytes() {
      const data = fsFiles.get(this.uri);
      if (!data) throw new Error(`Missing file: ${this.uri}`);
      return new Uint8Array(data);
    }
    delete() {
      fsFiles.delete(this.uri);
    }
  }

  const secureAddress = (key: string, options: any) =>
    `${options?.keychainService ?? "default"}::${key}`;

  const bindings: Record<string, any> = {
    "expo-secure-store": {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
      async getItemAsync(key: string, options: any) {
        secureCalls.push({ op: "get", key, options });
        if (failSecureGet) throw new Error("Keychain locked");
        return secureMap.get(secureAddress(key, options)) ?? null;
      },
      async setItemAsync(key: string, value: string, options: any) {
        secureCalls.push({ op: "set", key, options });
        if (beforeSecureSet) {
          const hook = beforeSecureSet;
          beforeSecureSet = null;
          await hook();
        }
        if (failSecureSet) throw new Error("Keychain write denied");
        secureMap.set(secureAddress(key, options), value);
      },
      async deleteItemAsync(key: string, options: any) {
        secureCalls.push({ op: "delete", key, options });
        if (beforeSecureDelete) {
          const hook = beforeSecureDelete;
          beforeSecureDelete = null;
          await hook();
        }
        if (failSecureDelete) throw new Error("Keychain delete denied");
        secureMap.delete(secureAddress(key, options));
      },
    },
    "expo-crypto": {
      CryptoDigestAlgorithm: { SHA256: "SHA-256" },
      async getRandomBytesAsync(count: number) {
        return new Uint8Array(randomBytes(count));
      },
      async digest(_alg: string, data: Uint8Array) {
        if (beforeCryptoDigest) {
          const hook = beforeCryptoDigest;
          beforeCryptoDigest = null;
          await hook();
        }
        const buf = createHash("sha256").update(Buffer.from(data)).digest();
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
    },
    "expo-file-system": {
      Directory: MockDirectory,
      File: MockFile,
      Paths: {
        cache: new MockDirectory("file:///mock-cache"),
      },
    },
  };

  function loadFreshModule() {
    const source = readFileSync(
      new URL("./courtroom-cache.ts", import.meta.url),
      "utf8",
    );
    const code = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    const mod = { exports: {} as any };
    new Function("require", "module", "exports", code)(
      (name: string) => {
        assert.ok(
          Object.hasOwn(bindings, name),
          `Unexpected dependency in courtroom-cache.ts: ${name}`,
        );
        return bindings[name];
      },
      mod,
      mod.exports,
    );
    return mod.exports as typeof import("./courtroom-cache.ts");
  }

  return {
    secureMap,
    secureCalls,
    fsFiles,
    fsDirs,
    setFailSecureGet: (v: boolean) => {
      failSecureGet = v;
    },
    setFailSecureSet: (v: boolean) => {
      failSecureSet = v;
    },
    setFailSecureDelete: (v: boolean) => {
      failSecureDelete = v;
    },
    setFailDirDelete: (v: boolean) => {
      failDirDelete = v;
    },
    setFailFileWrite: (v: boolean) => {
      failFileWrite = v;
    },
    setBeforeCryptoDigest: (fn: (() => Promise<void> | void) | null) => {
      beforeCryptoDigest = fn;
    },
    setBeforeSecureDelete: (fn: (() => Promise<void> | void) | null) => {
      beforeSecureDelete = fn;
    },
    setBeforeSecureSet: (fn: (() => Promise<void> | void) | null) => {
      beforeSecureSet = fn;
    },
    loadFreshModule,
  };
}

test("roundtrip encrypt/decrypt protects plaintext on disk, uses device-only SecureStore key, and refreshes nonce per write", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  assert.equal(cache.DEFAULT_COURTROOM_CACHE_TTL_MS, 2 * 60 * 60 * 1000);

  const scope = "co-1:u-1:sess-1";
  const key = "agenda:2026-12-20";
  const payload = {
    court: "Delhi High Court",
    caption: "शर्मा बनाम भारत संघ — Writ Petition 402/2026",
    items: Array.from({ length: 12 }, (_, idx) => ({
      serial: idx + 1,
      cnr: `DLHC0100${String(idx).padStart(4, "0")}2026`,
      note: "Final arguments before Court No. 4",
    })),
  };

  let clock = 1_700_000_000_000;
  await cache.writeCourtroomCache(scope, key, payload, undefined, () => clock);

  // Verify SecureStore key storage contract
  const setCalls = h.secureCalls.filter((c) => c.op === "set");
  assert.equal(setCalls.length, 1);
  assert.equal(setCalls[0].key, "master-key-v1");
  assert.deepEqual(setCalls[0].options, {
    keychainService: "caseops.courtroom-cache.v1",
    keychainAccessible: 2,
  });
  const storedHex = h.secureMap.get(
    "caseops.courtroom-cache.v1::master-key-v1",
  );
  assert.ok(storedHex && /^[0-9a-f]{64}$/.test(storedHex));

  // Verify file exists in cache dir and contains NO plaintext leaks
  assert.equal(h.fsFiles.size, 1);
  const [[fileUri, firstCipherEnvelope]] = [...h.fsFiles.entries()];
  assert.ok(
    fileUri.startsWith("file:///mock-cache/caseops-courtroom-cache/"),
  );
  assert.ok(fileUri.endsWith(".enc"));
  assert.equal(fileUri.includes("co-1"), false);
  assert.equal(fileUri.includes("2026-12-20"), false);
  const asciiEnvelope = Buffer.from(firstCipherEnvelope).toString("latin1");
  assert.equal(asciiEnvelope.includes("Delhi High Court"), false);
  assert.equal(asciiEnvelope.includes("DLHC0100"), false);

  // Synchronous memory hit
  const memHit = cache.readCourtroomMemoryCache<typeof payload>(
    scope,
    key,
    () => clock + 1000,
  );
  assert.deepEqual(memHit, { data: payload, savedAt: clock });

  // Simulate cold start (fresh module instance with empty memory cache, same SecureStore + disk)
  const cold = h.loadFreshModule();
  assert.equal(cold.readCourtroomMemoryCache(scope, key, () => clock + 1000), null);
  const diskHit = await cold.readCourtroomDiskCache<typeof payload>(
    scope,
    key,
    () => clock + 1000,
  );
  assert.deepEqual(diskHit, { data: payload, savedAt: clock });
  // Reading from disk hydrates memory cache
  assert.deepEqual(
    cold.readCourtroomMemoryCache<typeof payload>(scope, key, () => clock + 1000),
    { data: payload, savedAt: clock },
  );

  // Writing identical payload again generates a distinct random nonce & ciphertext
  await cache.writeCourtroomCache(scope, key, payload, undefined, () => clock);
  const secondCipherEnvelope = h.fsFiles.get(fileUri)!;
  assert.notDeepEqual(
    secondCipherEnvelope.slice(1, 17),
    firstCipherEnvelope.slice(1, 17),
  );
  assert.notDeepEqual(
    secondCipherEnvelope.slice(49),
    firstCipherEnvelope.slice(49),
  );
});

test("scope isolation rejects foreign company, user, sessionKey, and cross-file AAD replay", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;

  await cache.writeCourtroomCache(
    "co-alpha:u-1:sess-1",
    "cause-list:2026-12-20:",
    [{ case_title: "Confidential Alpha Matter" }],
    undefined,
    now,
  );

  // Foreign scopes return null from both memory and disk
  for (const foreign of [
    "co-beta:u-1:sess-1",
    "co-alpha:u-2:sess-1",
    "co-alpha:u-1:sess-2",
  ]) {
    assert.equal(
      cache.readCourtroomMemoryCache(foreign, "cause-list:2026-12-20:", now),
      null,
    );
    assert.equal(
      await cache.readCourtroomDiskCache(foreign, "cause-list:2026-12-20:", now),
      null,
    );
  }

  // Cross-file replay attack: copy Alpha's encrypted envelope into Beta's filename
  const alphaBytes = [...h.fsFiles.values()][0];
  const betaScope = "co-beta:u-1:sess-1";
  const betaKey = "cause-list:2026-12-20:";
  const betaHash = createHash("sha256")
    .update(`${betaScope}\0${betaKey}`)
    .digest("hex");
  const betaUri = `file:///mock-cache/caseops-courtroom-cache/${betaHash}.enc`;
  h.fsFiles.set(betaUri, new Uint8Array(alphaBytes));

  assert.equal(
    await cache.readCourtroomDiskCache(betaScope, betaKey, now),
    null,
  );
  assert.equal(
    h.fsFiles.has(betaUri),
    false,
    "AAD-mismatched replayed file must be deleted",
  );
});

test("tampered ciphertext, MAC, nonce, version, or corrupt envelope is rejected and deleted", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;
  const scope = "co-1:u-1:sess-1";
  const key = "agenda:2026-12-21";

  const mutations: Array<{ label: string; mutate: (buf: Uint8Array) => Uint8Array }> = [
    {
      label: "flipped ciphertext byte",
      mutate: (buf) => {
        const copy = new Uint8Array(buf);
        copy[copy.length - 1] ^= 0x01;
        return copy;
      },
    },
    {
      label: "flipped MAC byte",
      mutate: (buf) => {
        const copy = new Uint8Array(buf);
        copy[20] ^= 0x80;
        return copy;
      },
    },
    {
      label: "flipped nonce byte",
      mutate: (buf) => {
        const copy = new Uint8Array(buf);
        copy[3] ^= 0x40;
        return copy;
      },
    },
    {
      label: "unsupported version byte",
      mutate: (buf) => {
        const copy = new Uint8Array(buf);
        copy[0] = 2;
        return copy;
      },
    },
    {
      label: "truncated envelope",
      mutate: (buf) => buf.slice(0, 20),
    },
  ];

  for (const { label, mutate } of mutations) {
    await cache.writeCourtroomCache(scope, key, { secret: label }, undefined, now);
    const [[uri, bytes]] = [...h.fsFiles.entries()];
    h.fsFiles.set(uri, mutate(bytes));

    const result = await cache.readCourtroomDiskCache(scope, key, now);
    assert.equal(result, null, `Expected null for ${label}`);
    assert.equal(h.fsFiles.has(uri), false, `Expected corrupt file deletion for ${label}`);
    assert.equal(
      cache.readCourtroomMemoryCache(scope, key, now),
      null,
      `Expected memory entry cleared for ${label}`,
    );
  }
});

test("TTL expiry returns null from memory and disk and removes expired file", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const scope = "co-1:u-1:sess-1";
  const key = "agenda:2026-12-22";
  const t0 = 1_700_000_000_000;
  const ttlMs = 60_000;

  await cache.writeCourtroomCache(scope, key, { ok: true }, ttlMs, () => t0);
  assert.deepEqual(
    cache.readCourtroomMemoryCache(scope, key, () => t0 + ttlMs - 1),
    { data: { ok: true }, savedAt: t0 },
  );

  // At exact expiry boundary -> null from memory
  assert.equal(
    cache.readCourtroomMemoryCache(scope, key, () => t0 + ttlMs),
    null,
  );
  // Disk read also sees expiry, returns null, and deletes expired file
  assert.equal(h.fsFiles.size, 1);
  assert.equal(
    await cache.readCourtroomDiskCache(scope, key, () => t0 + ttlMs),
    null,
  );
  assert.equal(h.fsFiles.size, 0);
});

test("256KB max payload guard skips oversized payloads cleanly and evicts prior entry", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;
  const scope = "co-1:u-1:sess-1";
  const key = "agenda:huge";

  await cache.writeCourtroomCache(scope, key, { small: "ok" }, undefined, now);
  assert.ok(cache.readCourtroomMemoryCache(scope, key, now));
  assert.equal(h.fsFiles.size, 1);

  const oversized = { blob: "x".repeat(256 * 1024 + 100) };
  await cache.writeCourtroomCache(scope, key, oversized, undefined, now);
  assert.equal(cache.readCourtroomMemoryCache(scope, key, now), null);
  assert.equal(await cache.readCourtroomDiskCache(scope, key, now), null);
  assert.equal(h.fsFiles.size, 0);
});

test("max 24 entries bound evicts oldest entries in both memory and disk", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const scope = "co-1:u-1:sess-1";
  let clock = 1_700_000_000_000;

  for (let i = 0; i < 26; i++) {
    await cache.writeCourtroomCache(
      scope,
      `entry:${i}`,
      { index: i },
      undefined,
      () => clock,
    );
    clock += 10;
  }

  assert.equal(h.fsFiles.size, 24);
  // Oldest 2 entries evicted from memory & disk
  for (const evicted of [0, 1]) {
    assert.equal(
      cache.readCourtroomMemoryCache(scope, `entry:${evicted}`, () => clock),
      null,
    );
    assert.equal(
      await cache.readCourtroomDiskCache(scope, `entry:${evicted}`, () => clock),
      null,
    );
  }
  // Newest 24 entries retained in both memory & disk
  for (let i = 2; i < 26; i++) {
    assert.equal(
      cache.readCourtroomMemoryCache<{ index: number }>(
        scope,
        `entry:${i}`,
        () => clock,
      )?.data.index,
      i,
    );
    assert.equal(
      (
        await cache.readCourtroomDiskCache<{ index: number }>(
          scope,
          `entry:${i}`,
          () => clock,
        )
      )?.data.index,
      i,
    );
  }
});

test("single-entry eviction and full purgeCourtroomCache wipe memory, disk, and SecureStore cleanly", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;
  const scope = "co-1:u-1:sess-1";

  await cache.writeCourtroomCache(scope, "k1", { v: 1 }, undefined, now);
  await cache.writeCourtroomCache(scope, "k2", { v: 2 }, undefined, now);
  assert.equal(h.fsFiles.size, 2);

  await cache.evictCourtroomCacheEntry(scope, "k1");
  assert.equal(cache.readCourtroomMemoryCache(scope, "k1", now), null);
  assert.equal(await cache.readCourtroomDiskCache(scope, "k1", now), null);
  assert.deepEqual(cache.readCourtroomMemoryCache(scope, "k2", now), {
    data: { v: 2 },
    savedAt: now(),
  });
  assert.equal(h.fsFiles.size, 1);

  // Purge synchronously clears memory before Promise settles, then wipes disk & SecureStore
  const purgePromise = cache.purgeCourtroomCache();
  assert.equal(cache.readCourtroomMemoryCache(scope, "k2", now), null);
  await purgePromise;
  assert.equal(h.fsFiles.size, 0);
  assert.equal(
    h.fsDirs.has("file:///mock-cache/caseops-courtroom-cache"),
    false,
  );
  assert.equal(
    h.secureMap.has("caseops.courtroom-cache.v1::master-key-v1"),
    false,
  );

  // Purge never throws even when both FS delete and SecureStore delete fail
  await cache.writeCourtroomCache(scope, "k3", { v: 3 }, undefined, now);
  h.setFailDirDelete(true);
  h.setFailSecureDelete(true);
  await assert.doesNotReject(() => cache.purgeCourtroomCache());
  assert.equal(cache.readCourtroomMemoryCache(scope, "k3", now), null);
  // Fallback deleted individual files even when directory delete failed
  assert.equal(h.fsFiles.size, 0);
});

test("in-flight write racing with purgeCourtroomCache cannot resurrect purged data", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;
  const scope = "co-1:u-1:sess-1";

  h.setBeforeCryptoDigest(async () => {
    await cache.purgeCourtroomCache();
  });

  await cache.writeCourtroomCache(scope, "racing", { secret: "x" }, undefined, now);
  assert.equal(cache.readCourtroomMemoryCache(scope, "racing", now), null);
  assert.equal(h.fsFiles.size, 0);
});

test("createCourtroomResourceCache wires readMemory, readDisk, write, evict, and validate", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  let clock = 1_700_000_000_000;

  const adapter = cache.createCourtroomResourceCache<string[]>(
    "co-1:u-1:sess-1",
    "items",
    {
      ttlMs: 30_000,
      now: () => clock,
      validate: (raw) => {
        if (!Array.isArray(raw)) throw new Error("Expected array");
        return raw as string[];
      },
    },
  );

  assert.equal(adapter.readMemory?.(), null);
  await adapter.write?.(["Hearing 1", "Hearing 2"]);
  assert.deepEqual(adapter.readMemory?.(), {
    data: ["Hearing 1", "Hearing 2"],
    savedAt: clock,
  });
  assert.deepEqual(await adapter.readDisk?.(), {
    data: ["Hearing 1", "Hearing 2"],
    savedAt: clock,
  });
  assert.deepEqual(adapter.validate?.(["ok"]), ["ok"]);
  assert.throws(() => adapter.validate?.("bad"));

  await adapter.evict?.();
  assert.equal(adapter.readMemory?.(), null);
  assert.equal(await adapter.readDisk?.(), null);
});

test("slow in-flight purgeCourtroomCache cannot delete a master key created by a subsequent sign-in write", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;

  // First session creates an initial master key
  await cache.writeCourtroomCache("co-1:u-1:sess-1", "agenda", { s: 1 }, undefined, now);
  const firstKey = h.secureMap.get("caseops.courtroom-cache.v1::master-key-v1");
  assert.ok(firstKey);

  // Hold the purge's SecureStore.deleteItemAsync in flight
  let releaseDelete!: () => void;
  let deleteStarted!: () => void;
  const deleteEntered = new Promise<void>((resolve) => {
    deleteStarted = resolve;
  });
  const deleteGate = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  h.setBeforeSecureDelete(async () => {
    deleteStarted();
    await deleteGate;
  });

  const purgePromise = cache.purgeCourtroomCache();
  await deleteEntered;

  // Subsequent sign-in immediately writes to courtroom cache while old purge is still awaiting SecureStore delete
  const newWritePromise = cache.writeCourtroomCache(
    "co-1:u-1:sess-2",
    "agenda",
    { s: 2 },
    undefined,
    now,
  );

  // Release the old purge's deleteItemAsync
  releaseDelete();
  await Promise.all([purgePromise, newWritePromise]);

  // New master key MUST survive in SecureStore and be distinct from the purged key
  const secondKey = h.secureMap.get("caseops.courtroom-cache.v1::master-key-v1");
  assert.ok(secondKey && /^[0-9a-f]{64}$/.test(secondKey));
  assert.notEqual(secondKey, firstKey);

  // Cold read with a fresh module instance successfully decrypts the new session's cached payload
  const cold = h.loadFreshModule();
  const diskHit = await cold.readCourtroomDiskCache<{ s: number }>(
    "co-1:u-1:sess-2",
    "agenda",
    now,
  );
  assert.deepEqual(diskHit, { data: { s: 2 }, savedAt: now() });
});

test("purgeCourtroomCache called while an older setItemAsync is in flight wipes the stale key after it lands", async () => {
  const h = createHarness();
  const cache = h.loadFreshModule();
  const now = () => 1_700_000_000_000;

  let releaseSet!: () => void;
  let setStarted!: () => void;
  const setEntered = new Promise<void>((resolve) => {
    setStarted = resolve;
  });
  const setGate = new Promise<void>((resolve) => {
    releaseSet = resolve;
  });
  h.setBeforeSecureSet(async () => {
    setStarted();
    await setGate;
  });

  const staleWrite = cache.writeCourtroomCache(
    "co-1:u-1:sess-1",
    "stale",
    { secret: true },
    undefined,
    now,
  );
  await setEntered;

  const purge = cache.purgeCourtroomCache();
  releaseSet();
  await Promise.all([staleWrite, purge]);

  assert.equal(
    h.secureMap.has("caseops.courtroom-cache.v1::master-key-v1"),
    false,
  );
  assert.equal(h.fsFiles.size, 0);
});

