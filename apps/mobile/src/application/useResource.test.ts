import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import ts from "typescript";
import { ContractError } from "../domain/contracts.ts";
import { readFailure } from "../domain/repository.ts";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import type {
  Resource,
  ResourceCacheAdapter,
  UseResourceOptions,
} from "./useResource.ts";

function loadUseResource() {
  const source = readFileSync(
    new URL("./useResource.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const bindings: Record<string, unknown> = {
    react: React,
    "../domain/repository": { readFailure },
  };
  const mod = { exports: {} as any };
  new Function("require", "module", "exports", code)(
    (name: string) => {
      assert.ok(
        Object.hasOwn(bindings, name),
        `useResource.ts must only import react and ../domain/repository (got ${name})`,
      );
      return bindings[name];
    },
    mod,
    mod.exports,
  );
  return mod.exports as {
    useResource: <T>(
      key: string,
      load: (signal: AbortSignal) => Promise<T>,
      enabled?: boolean,
      cacheOrOptions?: ResourceCacheAdapter<T> | UseResourceOptions<T> | null,
    ) => { resource: Resource<T>; reload: () => void };
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("useResource maintains exact import closure and 3-arg backward compatibility", async () => {
  const { useResource } = loadUseResource();
  const observed: Resource<string>[] = [];
  let reloadFn: (() => void) | null = null;
  let pending = deferred<string>();
  let calls = 0;

  function Probe({ rKey, enabled }: { rKey: string; enabled: boolean }) {
    const { resource, reload } = useResource(
      rKey,
      () => {
        calls++;
        return pending.promise;
      },
      enabled,
    );
    observed.push(resource);
    reloadFn = reload;
    return React.createElement("Text", null, resource.state);
  }

  const tree = renderTree(
    React.createElement(Probe, { rKey: "k1", enabled: false }),
  );
  assert.equal(calls, 0);
  assert.equal(observed[observed.length - 1].state, "loading");

  tree.rerender(React.createElement(Probe, { rKey: "k1", enabled: true }));
  assert.equal(calls, 1);
  assert.equal(observed[observed.length - 1].state, "loading");

  pending.resolve("live-v1");
  await tree.flush(4);
  assert.deepEqual(observed[observed.length - 1], {
    state: "ready",
    data: "live-v1",
  });

  // Reload triggers new live fetch
  pending = deferred<string>();
  reloadFn!();
  await tree.flush(2);
  assert.equal(calls, 2);
  pending.reject(Object.assign(new Error("Forbidden"), { status: 403 }));
  await tree.flush(4);
  const last = observed[observed.length - 1];
  assert.equal(last.state, "error");
  if (last.state === "error") {
    assert.equal(last.error.kind, "restricted");
  }
  tree.unmount();
});

test("useResource with memory cache hit renders immediately with zero loading flash, then updates on live response", async () => {
  const { useResource } = loadUseResource();
  const states: Resource<string>[] = [];
  const written: string[] = [];
  const pending = deferred<string>();
  const savedAt = 1_700_000_000_000;

  const cache: ResourceCacheAdapter<string> = {
    readMemory: () => ({ data: "cached-brief", savedAt }),
    write: (data) => {
      written.push(data);
    },
  };

  function Probe() {
    const { resource } = useResource("agenda:today", () => pending.promise, true, {
      cache,
    });
    states.push(resource);
    return React.createElement(
      "Text",
      null,
      resource.state === "ready" ? resource.data : resource.state,
    );
  }

  const tree = renderTree(React.createElement(Probe));
  // First synchronous render must already be ready (zero skeleton flash!)
  assert.equal(states[0].state, "ready");
  if (states[0].state === "ready") {
    assert.equal(states[0].data, "cached-brief");
    assert.equal(states[0].stale, false);
    assert.equal(states[0].syncedAt, savedAt);
    assert.equal(states[0].refreshing, true);
  }
  assert.equal(
    states.some((s) => s.state === "loading"),
    false,
    "Must never flash loading state when memory cache hits",
  );

  pending.resolve("fresh-brief");
  await tree.flush(4);
  const finalState = states[states.length - 1];
  assert.equal(finalState.state, "ready");
  if (finalState.state === "ready") {
    assert.equal(finalState.data, "fresh-brief");
    assert.equal(finalState.stale, false);
    assert.equal(finalState.refreshing, false);
    assert.ok(typeof finalState.syncedAt === "number");
  }
  assert.deepEqual(written, ["fresh-brief"]);
  tree.unmount();
});

test("useResource falls back to encrypted disk cache on retryable offline/5xx failures and validates shape", async () => {
  const { useResource } = loadUseResource();
  const savedAt = 1_700_000_000_000;

  for (const retryableErr of [
    new TypeError("Network request failed"),
    Object.assign(new Error("Gateway down"), { status: 503 }),
    Object.assign(new Error("Server error"), { status: 500 }),
    Object.assign(new Error("No network"), { status: 0 }),
  ]) {
    const latest: { current: Resource<{ rows: number }> } = {
      current: { state: "loading" },
    };
    let diskReads = 0;
    const adapter: ResourceCacheAdapter<{ rows: number }> = {
      readMemory: () => null,
      readDisk: async () => {
        diskReads++;
        return { data: { rows: 4 }, savedAt };
      },
      validate: (raw) => {
        const obj = raw as { rows?: unknown };
        if (!obj || typeof obj.rows !== "number") throw new Error("Bad shape");
        return { rows: obj.rows };
      },
    };

    function Probe() {
      const { resource } = useResource(
        "cause-list:2026-12-20",
        async () => {
          throw retryableErr;
        },
        true,
        adapter, // Also exercises direct ResourceCacheAdapter 4th arg
      );
      latest.current = resource;
      return React.createElement("Text", null, resource.state);
    }

    const tree = renderTree(React.createElement(Probe));
    await tree.flush(6);
    assert.equal(diskReads, 1);
    assert.equal(latest.current.state, "ready");
    if (latest.current.state === "ready") {
      assert.deepEqual(latest.current.data, { rows: 4 });
      assert.equal(latest.current.stale, true);
      assert.equal(latest.current.syncedAt, savedAt);
      assert.equal(latest.current.refreshing, false);
      assert.ok(
        typeof latest.current.offlineMessage === "string" &&
          latest.current.offlineMessage.length > 0,
      );
    }
    tree.unmount();
  }

  // Invalid disk cache shape triggers eviction and error state
  let evictions = 0;
  const invalidResult: { current: Resource<{ rows: number }> } = {
    current: { state: "loading" },
  };
  function InvalidProbe() {
    const { resource } = useResource(
      "cause-list:bad",
      async () => {
        throw new TypeError("offline");
      },
      true,
      {
        cache: {
          readMemory: () => null,
          readDisk: async () => ({ data: "corrupt" as any, savedAt }),
          validate: () => {
            throw new Error("schema drift");
          },
          evict: () => {
            evictions++;
          },
        },
      },
    );
    invalidResult.current = resource;
    return React.createElement("Text", null, resource.state);
  }
  const badTree = renderTree(React.createElement(InvalidProbe));
  await badTree.flush(6);
  assert.equal(evictions, 1);
  assert.equal(invalidResult.current.state, "error");
  badTree.unmount();
});

test("useResource IMMEDIATELY evicts cache and never serves stale private data on 401/403/404/426/contract/non-retryable errors", async () => {
  const { useResource } = loadUseResource();
  const savedAt = 1_700_000_000_000;

  const nonRetryableErrors: Array<{ label: string; error: unknown }> = [
    { label: "401 Unauthorized", error: Object.assign(new Error("Unauthorized"), { status: 401 }) },
    { label: "403 Forbidden", error: Object.assign(new Error("Forbidden"), { status: 403 }) },
    { label: "404 Not Found", error: Object.assign(new Error("Not Found"), { status: 404 }) },
    { label: "426 Upgrade Required", error: Object.assign(new Error("Upgrade"), { status: 426 }) },
    { label: "ContractError", error: new ContractError("invalid payload") },
    { label: "explicit retryable=false", error: Object.assign(new Error("Denied"), { retryable: false }) },
    { label: "unknown non-HTTP error", error: new Error("Unexpected policy error") },
  ];

  for (const { label, error } of nonRetryableErrors) {
    let evictions = 0;
    let diskReads = 0;
    const latest: { current: Resource<string> } = {
      current: { state: "loading" },
    };
    const pending = deferred<string>();

    function Probe() {
      const { resource } = useResource(
        `restricted:${label}`,
        () => pending.promise,
        true,
        {
          cache: {
            readMemory: () => ({ data: "PRIVATE-STALE-DATA", savedAt }),
            readDisk: async () => {
              diskReads++;
              return { data: "PRIVATE-DISK-DATA", savedAt };
            },
            evict: () => {
              evictions++;
            },
          },
        },
      );
      latest.current = resource;
      return React.createElement("Text", null, resource.state);
    }

    const tree = renderTree(React.createElement(Probe));
    // Initially showed memory hit while revalidating
    assert.equal(latest.current.state, "ready");

    pending.reject(error);
    await tree.flush(5);
    assert.equal(evictions, 1, `Must evict cache on ${label}`);
    assert.equal(diskReads, 0, `Must NEVER read disk cache on ${label}`);
    assert.equal(
      latest.current.state,
      "error",
      `Must clear stale private data on ${label}`,
    );
    tree.unmount();
  }
});

test("useResource discards late disk fallback after unmount and ignores cache write/evict failures", async () => {
  const { useResource } = loadUseResource();
  const diskDeferred = deferred<{ data: string; savedAt: number } | null>();
  const latest: { current: Resource<string> } = {
    current: { state: "loading" },
  };

  function UnmountProbe() {
    const { resource } = useResource(
      "unmount-race",
      async () => {
        throw new TypeError("offline");
      },
      true,
      {
        cache: {
          readMemory: () => null,
          readDisk: () => diskDeferred.promise,
        },
      },
    );
    latest.current = resource;
    return React.createElement("Text", null, resource.state);
  }

  const tree = renderTree(React.createElement(UnmountProbe));
  await tree.flush(3);
  tree.unmount();
  diskDeferred.resolve({ data: "late-data", savedAt: 1_700_000_000_000 });
  await Promise.resolve();
  assert.equal(latest.current.state, "loading");

  // Throwing write() does not break live ready state
  const writeResult: { current: Resource<string> } = {
    current: { state: "loading" },
  };
  function ThrowingWriteProbe() {
    const { resource } = useResource(
      "write-fail",
      async () => "live-ok",
      true,
      {
        cache: {
          readMemory: () => null,
          write: () => Promise.reject(new Error("disk full")),
        },
      },
    );
    writeResult.current = resource;
    return React.createElement("Text", null, resource.state);
  }
  const tree2 = renderTree(React.createElement(ThrowingWriteProbe));
  await tree2.flush(4);
  assert.equal(writeResult.current.state, "ready");
  if (writeResult.current.state === "ready") {
    assert.equal(writeResult.current.data, "live-ok");
  }
  tree2.unmount();
});

test("useResource invalidates cached result when enabled transitions false so re-enable never flashes stale data without refreshing, and evicts corrupt memory cache inside useEffect", async () => {
  const { useResource } = loadUseResource();
  const observed: Resource<string>[] = [];
  let pending = deferred<string>();
  let calls = 0;

  function EnabledProbe({ enabled }: { enabled: boolean }) {
    const { resource } = useResource(
      "toggle-key",
      () => {
        calls++;
        return pending.promise;
      },
      enabled,
    );
    observed.push(resource);
    return React.createElement("Text", null, resource.state);
  }

  const tree = renderTree(React.createElement(EnabledProbe, { enabled: true }));
  pending.resolve("secret-v1");
  await tree.flush(4);
  assert.equal(observed[observed.length - 1].state, "ready");

  // Disable resource -> cached result must be invalidated (loading)
  tree.rerender(React.createElement(EnabledProbe, { enabled: false }));
  await tree.flush(4);
  assert.equal(observed[observed.length - 1].state, "loading");

  // Re-enable -> first frame MUST be loading (never flashing secret-v1 without refreshing)
  pending = deferred<string>();
  const beforeReenable = observed.length;
  tree.rerender(React.createElement(EnabledProbe, { enabled: true }));
  assert.equal(
    observed[beforeReenable].state,
    "loading",
    "Re-enabling must not flash stale ready data on first frame",
  );
  assert.equal(calls, 2);
  pending.resolve("secret-v2");
  await tree.flush(4);
  const finalRes = observed[observed.length - 1];
  assert.equal(finalRes.state, "ready");
  if (finalRes.state === "ready") {
    assert.equal(finalRes.data, "secret-v2");
  }
  tree.unmount();

  // Corrupt memory cache must NOT call evict() synchronously during render; eviction happens inside useEffect
  const timeline: string[] = [];
  const nextLoad = deferred<string>();
  function CorruptMemoryProbe() {
    timeline.push("render-start");
    const { resource } = useResource("corrupt-mem", () => nextLoad.promise, true, {
      cache: {
        readMemory: () => ({ data: "corrupt-payload", savedAt: 1_700_000_000_000 }),
        validate: () => {
          throw new Error("corrupt memory shape");
        },
        evict: () => {
          timeline.push("evict");
        },
      },
    });
    timeline.push(`render-end:${resource.state}`);
    return React.createElement("Text", null, resource.state);
  }
  const tree2 = renderTree(React.createElement(CorruptMemoryProbe));
  await tree2.flush(4);
  const firstRenderEnd = timeline.indexOf("render-end:loading");
  const firstEvict = timeline.indexOf("evict");
  assert.ok(firstRenderEnd >= 0, "Corrupt memory hit must fall back to loading");
  assert.ok(firstEvict > firstRenderEnd, "safeEvict must execute in useEffect after render, never during render");
  nextLoad.resolve("recovered");
  await tree2.flush(4);
  tree2.unmount();
});

