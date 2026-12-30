import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import {
  acquireDocumentPickerLease,
  clearDocumentPickerLeases,
  isDocumentPickerLeaseActive,
} from "./picker-lease.ts";

function loadNativeModule(getDocumentAsync: () => Promise<any>) {
  const code = ts.transpileModule(
    readFileSync(new URL("./native.ts", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  class StubDir {
    uri = "file:///cache/stub";
    exists = false;
    create() {}
    delete() {}
    list() {
      return [];
    }
  }
  class StubFile {
    uri = "file:///cache/stub/file";
    exists = false;
    size = 0;
    delete() {}
    async bytes() {
      return new Uint8Array(0);
    }
  }
  const bindings: Record<string, any> = {
    "expo-document-picker": { getDocumentAsync },
    "expo-image-picker": {
      CameraType: { back: "back" },
      requestCameraPermissionsAsync: async () => ({ granted: false }),
      launchCameraAsync: async () => ({ canceled: true }),
    },
    "expo-constants": { __esModule: true, default: { expoConfig: { extra: {} } } },
    "react-native": { Platform: { OS: "android" } },
    "expo-file-system": {
      Directory: StubDir,
      File: StubFile,
      FileMode: { ReadOnly: "r", WriteOnly: "w" },
      Paths: {
        cache: { uri: "file:///cache" },
        document: { uri: "file:///documents" },
      },
    },
    "expo-crypto": { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
    "./contracts": { MAX_NATIVE_UPLOAD_BYTES: 25 * 1024 * 1024 },
    "./api": {
      nativeMultipart: () => ({}),
      stagedMultipartUri: (uri: string) => uri,
    },
    "./staging": {
      copyBounded: async () => {},
      createStagingArea: () => ({
        prepare: async () => {
          throw new Error("not used");
        },
        cleanupPickedFile: () => {},
        purge: () => {},
      }),
      pickerMimeTypes: ["application/pdf"],
    },
    "./private-imports": {
      createPrivateImportArea: () => ({
        cleanupPickedFile: () => {},
        purge: () => {},
      }),
      iosImportRoot: (u: string) => u,
      iosPickerCacheRoot: (u: string) => u,
      pickPrivateIosCopy: async (fn: () => Promise<any>) => fn(),
      runPrivateFileCleanup: (fns: Array<() => void>) => {
        for (const fn of fns) fn();
      },
    },
    "./native-preparation-diagnostics": {
      createNativePreparationDiagnostics: () => ({
        begin: () => {},
        report: () => {},
        sync: (_: string, fn: () => any) => fn(),
        async: (_: string, fn: () => Promise<any>) => fn(),
        selected: () => {},
        deleted: () => {},
        deletedUnder: () => {},
        unavailable: () => {},
      }),
      nativePickedDomain: () => "other",
    },
    "./camera": {
      cameraCacheRoot: (u: string) => u,
      createCameraCache: () => ({
        cleanupPickedFile: () => {},
        purge: () => {},
        retainOnly: () => {},
      }),
      createPhotoCapture: () => async () => null,
    },
    "./picker-lease": { acquireDocumentPickerLease },
  };
  const mod = { exports: {} as any };
  new Function("require", "module", "exports", code)(
    (name: string) => {
      assert.ok(Object.hasOwn(bindings, name), `Unexpected dependency ${name}`);
      return bindings[name];
    },
    mod,
    mod.exports,
  );
  return mod.exports as typeof import("./native.ts");
}

test("pickBoundedDocumentBytes holds document picker lease while picking and releases on cancel or error", async () => {
  clearDocumentPickerLeases();
  let activeDuringPick = false;
  const nativeCancel = loadNativeModule(async () => {
    activeDuringPick = isDocumentPickerLeaseActive();
    return { canceled: true, assets: [] };
  });
  const cancelled = await nativeCancel.pickBoundedDocumentBytes({ maxBytes: 1024 });
  assert.equal(cancelled, null);
  assert.equal(activeDuringPick, true);
  assert.equal(isDocumentPickerLeaseActive(), false);

  let activeDuringError = false;
  const nativeErr = loadNativeModule(async () => {
    activeDuringError = isDocumentPickerLeaseActive();
    throw new Error("picker failed");
  });
  await assert.rejects(
    nativeErr.pickBoundedDocumentBytes({ maxBytes: 1024 }),
    /picker failed/,
  );
  assert.equal(activeDuringError, true);
  assert.equal(isDocumentPickerLeaseActive(), false);
  assert.equal(nativeErr.isBoundedDocumentPickerActive(), false);
});

test("pickBoundedDocumentBytes resolves text/csv/md/vtt/srt/pdf MIME types, tracks activeBoundedPickerCount, and rejects invalid inputs", async () => {
  clearDocumentPickerLeases();
  let preparedName = "";
  let fileBytes = new Uint8Array([1, 2, 3]);
  const loadWithStager = (
    assetFactory: () => Promise<any>,
    opts?: { abortBeforeBytes?: boolean; returnWrongSize?: boolean },
  ) => {
    const code = ts.transpileModule(
      readFileSync(new URL("./native.ts", import.meta.url), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText;
    class StubDir {
      uri = "file:///cache/stub";
      exists = false;
      create() {}
      delete() {}
      list() {
        return [];
      }
    }
    class StubFile {
      uri = "file:///cache/stub/file";
      exists = true;
      size = fileBytes.length;
      delete() {}
      async bytes() {
        return opts?.returnWrongSize ? new Uint8Array([1]) : fileBytes;
      }
    }
    const bindings: Record<string, any> = {
      "expo-document-picker": { getDocumentAsync: assetFactory },
      "expo-image-picker": {
        CameraType: { back: "back" },
        requestCameraPermissionsAsync: async () => ({ granted: false }),
        launchCameraAsync: async () => ({ canceled: true }),
      },
      "expo-constants": { __esModule: true, default: { expoConfig: { extra: {} } } },
      "react-native": { Platform: { OS: "android" } },
      "expo-file-system": {
        Directory: StubDir,
        File: StubFile,
        FileMode: { ReadOnly: "r", WriteOnly: "w" },
        Paths: {
          cache: { uri: "file:///cache" },
          document: { uri: "file:///documents" },
        },
      },
      "expo-crypto": { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
      "./contracts": { MAX_NATIVE_UPLOAD_BYTES: 25 * 1024 * 1024 },
      "./api": {
        nativeMultipart: () => ({}),
        stagedMultipartUri: (uri: string) => uri,
      },
      "./staging": {
        copyBounded: async () => {},
        createStagingArea: () => ({
          prepare: async (asset: any) => {
            preparedName = asset.name;
            return {
              part: { uri: "file:///cache/stub/staged", type: "application/pdf" },
              size: fileBytes.length,
              dispose: () => {},
            };
          },
          cleanupPickedFile: () => {},
          purge: () => {},
        }),
        pickerMimeTypes: ["application/pdf"],
      },
      "./private-imports": {
        createPrivateImportArea: () => ({
          cleanupPickedFile: () => {},
          purge: () => {},
        }),
        iosImportRoot: (u: string) => u,
        iosPickerCacheRoot: (u: string) => u,
        pickPrivateIosCopy: async (fn: () => Promise<any>) => fn(),
        runPrivateFileCleanup: (fns: Array<() => void>) => {
          for (const fn of fns) fn();
        },
      },
      "./native-preparation-diagnostics": {
        createNativePreparationDiagnostics: () => ({
          begin: () => {},
          report: () => {},
          sync: (_: string, fn: () => any) => fn(),
          async: (_: string, fn: () => Promise<any>) => fn(),
          selected: () => {},
          deleted: () => {},
          deletedUnder: () => {},
          unavailable: () => {},
        }),
        nativePickedDomain: () => "other",
      },
      "./camera": {
        cameraCacheRoot: (u: string) => u,
        createCameraCache: () => ({
          cleanupPickedFile: () => {},
          purge: () => {},
          retainOnly: () => {},
        }),
        createPhotoCapture: () => async () => null,
      },
      "./picker-lease": { acquireDocumentPickerLease },
    };
    const mod = { exports: {} as any };
    new Function("require", "module", "exports", code)(
      (name: string) => bindings[name],
      mod,
      mod.exports,
    );
    return mod.exports as typeof import("./native.ts");
  };

  const cases: Array<[string, string | undefined, string, string[]]> = [
    ["transcript.vtt", "application/octet-stream", "text/vtt", ["text/vtt", "text/plain"]],
    ["matters.csv", "application/octet-stream", "text/csv", ["text/csv", "text/plain"]],
    ["notes.md", "application/octet-stream", "text/markdown", ["text/markdown"]],
    ["captions.srt", "application/octet-stream", "text/plain", ["application/x-subrip", "text/plain"]],
    ["brief.pdf", "application/pdf; charset=utf-8", "application/pdf", ["application/pdf"]],
    ["scan.pdf", "application/octet-stream", "application/pdf", ["application/pdf"]],
    [
      "agreement.docx",
      "application/zip",
      "application/zip",
      ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ],
    ["photo.jpg", "application/octet-stream", "application/pdf", ["image/*"]],
  ];
  for (const [name, mimeType, expectedMime, requestedTypes] of cases) {
    const mod = loadWithStager(async () => ({
      canceled: false,
      assets: [{ uri: `file:///tmp/${name}`, name, mimeType, size: 3 }],
    }));
    const picked = await mod.pickBoundedDocumentBytes({
      maxBytes: 1024,
      types: requestedTypes,
    });
    assert.ok(picked);
    assert.equal(picked.name, name);
    assert.equal(picked.mimeType, expectedMime);
    assert.equal(mod.isBoundedDocumentPickerActive(), false);
  }
  assert.ok(preparedName.length > 0);

  // Narrowed options.types rejects disallowed extensions and mismatched explicit MIMEs
  const docxOnlyMod = loadWithStager(async () => ({
    canceled: false,
    assets: [{ uri: "file:///tmp/brief.pdf", name: "brief.pdf", mimeType: "application/pdf", size: 3 }],
  }));
  await assert.rejects(
    () =>
      docxOnlyMod.pickBoundedDocumentBytes({
        maxBytes: 1024,
        types: [
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ],
      }),
    /not allowed for this action/i,
  );
  // Including application/octet-stream alongside caption types must NOT allow PDFs
  await assert.rejects(
    () =>
      docxOnlyMod.pickBoundedDocumentBytes({
        maxBytes: 1024,
        types: ["text/plain", "text/vtt", "application/x-subrip", "application/octet-stream"],
      }),
    /not allowed for this action/i,
  );
  // Mismatched explicit MIME on an allowed extension is also rejected
  const spoofedMimeMod = loadWithStager(async () => ({
    canceled: false,
    assets: [{ uri: "file:///tmp/brief.pdf", name: "brief.pdf", mimeType: "text/html", size: 3 }],
  }));
  await assert.rejects(
    () =>
      spoofedMimeMod.pickBoundedDocumentBytes({
        maxBytes: 1024,
        types: ["application/pdf"],
      }),
    /does not match the requested format/i,
  );

  // Invalid maxBytes, path separators, wrong byte length, and aborted signal
  const badMod = loadWithStager(async () => ({
    canceled: false,
    assets: [{ uri: "file:///tmp/bad.pdf", name: "../evil.pdf", mimeType: "application/pdf", size: 3 }],
  }));
  await assert.rejects(() => badMod.pickBoundedDocumentBytes({ maxBytes: 0 }), /Invalid bounded/);
  await assert.rejects(() => badMod.pickBoundedDocumentBytes({ maxBytes: 1024 }), /filename/);

  const wrongSizeMod = loadWithStager(
    async () => ({
      canceled: false,
      assets: [{ uri: "file:///tmp/ok.pdf", name: "ok.pdf", mimeType: "application/pdf", size: 3 }],
    }),
    { returnWrongSize: true },
  );
  await assert.rejects(
    () => wrongSizeMod.pickBoundedDocumentBytes({ maxBytes: 1024 }),
    /bounded size limit/,
  );

  const ac = new AbortController();
  ac.abort();
  const abortMod = loadWithStager(async () => ({
    canceled: false,
    assets: [{ uri: "file:///tmp/ok.pdf", name: "ok.pdf", mimeType: "application/pdf", size: 3 }],
  }));
  await assert.rejects(
    () => abortMod.pickBoundedDocumentBytes({ maxBytes: 1024, signal: ac.signal }),
    /File preparation ended/,
  );
});

test("pickBoundedDocumentBytes rejects concurrent calls without invoking picker or purging active temp files", async () => {
  clearDocumentPickerLeases();
  let pickCalls = 0;
  let releasePick!: (value: any) => void;
  const nativeMod = loadNativeModule(() => {
    pickCalls += 1;
    return new Promise((resolve) => {
      releasePick = resolve;
    });
  });

  const first = nativeMod.pickBoundedDocumentBytes({ maxBytes: 1024 });
  assert.equal(nativeMod.isBoundedDocumentPickerActive(), true);
  assert.equal(pickCalls, 1);

  await assert.rejects(
    () => nativeMod.pickBoundedDocumentBytes({ maxBytes: 1024 }),
    /Finish the current file selection first/,
  );
  assert.equal(
    pickCalls,
    1,
    "Concurrent pick must fail fast before calling DocumentPicker or purging temps",
  );
  assert.equal(nativeMod.isBoundedDocumentPickerActive(), true);

  releasePick({ canceled: true, assets: [] });
  assert.equal(await first, null);
  assert.equal(nativeMod.isBoundedDocumentPickerActive(), false);
  assert.equal(isDocumentPickerLeaseActive(), false);
});

