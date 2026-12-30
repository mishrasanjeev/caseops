import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { PrivateExportDeps } from "./private-export.ts";

function joinUri(base: string, name: string): string {
  return `${String(base).replace(/\/+$/, "")}/${String(name).replace(/^\/+/, "")}`;
}

function createHarness(platformOS: string = "android") {
  const fsFiles = new Map<string, Uint8Array>();
  const fsDirs = new Set<string>(["file:///mock-cache"]);
  const previewCalls: Array<{ uri: string; options: unknown }> = [];
  const shareCalls: Array<{ title?: string; message?: string; url?: string }> =
    [];
  let previewBehavior: "ok" | "throw" | "absent" = "ok";
  let shareShouldThrow = false;
  let writeShouldThrow = false;
  let failDirDeleteNames = new Set<string>();
  let failEntryDelete = false;
  let uuidSeq = 0;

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
      const leaf = this.uri.split("/").pop() || "";
      if (failDirDeleteNames.has(leaf)) {
        throw new Error(`Dir delete blocked: ${leaf}`);
      }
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
      const out: Array<MockFile | MockDirectory> = [];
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
    preview?: (options?: { mimeType?: string; title?: string }) => Promise<void>;
    constructor(base: string | MockDirectory, ...segments: string[]) {
      let uri = typeof base === "string" ? base : base.uri;
      for (const seg of segments) uri = joinUri(uri, seg);
      this.uri = uri;
      if (previewBehavior !== "absent") {
        this.preview = async (options) => {
          previewCalls.push({ uri: this.uri, options });
          if (previewBehavior === "throw") {
            throw new Error("ActivityNotFoundException: no viewer");
          }
        };
      }
    }
    get exists() {
      return fsFiles.has(this.uri);
    }
    async write(content: Uint8Array) {
      if (writeShouldThrow) throw new Error("ENOSPC");
      fsFiles.set(this.uri, new Uint8Array(content));
    }
    delete() {
      if (failEntryDelete) throw new Error("EPERM");
      fsFiles.delete(this.uri);
    }
  }

  const bindings: Record<string, unknown> = {
    "expo-crypto": {
      randomUUID: () =>
        `1111111${++uuidSeq}-2222-4333-8444-555555555555`,
    },
    "expo-file-system": {
      Directory: MockDirectory,
      File: MockFile,
      Paths: {
        cache: new MockDirectory("file:///mock-cache"),
      },
    },
    "react-native": {
      Platform: {
        get OS() {
          return platformOS;
        },
      },
      Share: {
        async share(content: { title?: string; message?: string; url?: string }) {
          shareCalls.push(content);
          if (shareShouldThrow) throw new Error("Share sheet dismissed/failed");
          return { action: "sharedAction" };
        },
      },
    },
  };

  const source = readFileSync(
    new URL("./private-export.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function("require", "module", "exports", code)(
    (name: string) => {
      assert.ok(
        Object.hasOwn(bindings, name),
        `Unexpected dependency in private-export.ts: ${name}`,
      );
      return bindings[name];
    },
    mod,
    mod.exports,
  );

  return {
    api: mod.exports as typeof import("./private-export.ts"),
    fsFiles,
    fsDirs,
    previewCalls,
    shareCalls,
    MockDirectory,
    MockFile,
    setPlatform: (next: string) => {
      platformOS = next;
    },
    setPreviewBehavior: (next: "ok" | "throw" | "absent") => {
      previewBehavior = next;
    },
    setShareShouldThrow: (next: boolean) => {
      shareShouldThrow = next;
    },
    setWriteShouldThrow: (next: boolean) => {
      writeShouldThrow = next;
    },
    setFailDirDeleteNames: (names: string[]) => {
      failDirDeleteNames = new Set(names);
    },
    setFailEntryDelete: (next: boolean) => {
      failEntryDelete = next;
    },
    seedDirFile(dirName: string, filename: string, content = "x") {
      const dirUri = `file:///mock-cache/${dirName}`;
      fsDirs.add(dirUri);
      fsFiles.set(`${dirUri}/${filename}`, new TextEncoder().encode(content));
    },
  };
}

test("PRIVATE_EXPORT_DIR and LEGACY_EXPORT_DIRS match expected private cache inventory", () => {
  const h = createHarness();
  assert.equal(h.api.PRIVATE_EXPORT_DIR, "caseops-private-exports-v1");
  assert.deepEqual(h.api.LEGACY_EXPORT_DIRS, [
    "caseops-billing-pdfs",
    "caseops-rendition-pdfs",
    "caseops-matter-invoices",
    "caseops-contract-files",
    "caseops-notice-files",
    "caseops-court-orders",
  ]);
});

test("sanitizeExportFilename blocks traversal, dot names, control chars, applies fallback ext, and bounds <= 120 chars", () => {
  const { sanitizeExportFilename } = createHarness().api;

  assert.equal(sanitizeExportFilename("../../etc/passwd", "pdf"), "passwd.pdf");
  assert.equal(
    sanitizeExportFilename("foo\\bar\\Order (Final).PDF"),
    "Order_Final_.pdf",
  );
  assert.equal(sanitizeExportFilename("dir/..", "pdf"), "document.pdf");
  assert.equal(sanitizeExportFilename(".", "pdf"), "document.pdf");
  assert.equal(sanitizeExportFilename("..", "pdf"), "document.pdf");
  assert.equal(sanitizeExportFilename("...", "pdf"), "document.pdf");
  assert.equal(sanitizeExportFilename("///", ".TXT"), "document.txt");
  assert.equal(sanitizeExportFilename("", ""), "document");
  assert.equal(sanitizeExportFilename("   "), "document");
  assert.equal(
    sanitizeExportFilename("report\x00\r\nname.pdf"),
    "reportname.pdf",
  );
  assert.equal(sanitizeExportFilename(".hidden", "txt"), "hidden.txt");
  assert.equal(sanitizeExportFilename("foo..bar.docx"), "foo.bar.docx");
  assert.equal(sanitizeExportFilename("invoice-2026", "pdf"), "invoice-2026.pdf");
  assert.equal(sanitizeExportFilename("contract.docx", "pdf"), "contract.docx");

  // Long filename bounded <= 120 chars while preserving extension
  const longName = `${"a".repeat(200)}.pdf`;
  const bounded = sanitizeExportFilename(longName);
  assert.equal(bounded.length, 120);
  assert.ok(bounded.endsWith(".pdf"));
  assert.equal(bounded.includes(".."), false);
  assert.equal(/[/\\]/.test(bounded), false);

  // Overlong bogus extension falls back cleanly within 120 chars
  const bogusExt = `brief.${"x".repeat(150)}`;
  const boundedBogus = sanitizeExportFilename(bogusExt, "pdf");
  assert.ok(boundedBogus.length <= 120);
  assert.ok(boundedBogus.endsWith(".pdf"));
});

test("openPrivateExportFile refuses empty bytes without touching disk", async () => {
  const h = createHarness("android");
  await assert.rejects(
    () =>
      h.api.openPrivateExportFile({
        bytes: new Uint8Array(0),
        filename: "empty.pdf",
        mimeType: "application/pdf",
      }),
    /empty/i,
  );
  assert.equal(h.fsFiles.size, 0);
  assert.equal(h.previewCalls.length, 0);
  assert.equal(h.shareCalls.length, 0);
});

test("Android openPrivateExportFile uses File.preview with mimeType, cleans prior handoff files, and surfaces missing-viewer errors cleanly", async () => {
  const h = createHarness("android");
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

  // Seed an older handoff file inside caseops-private-exports-v1
  h.seedDirFile(h.api.PRIVATE_EXPORT_DIR, "old-handoff.pdf", "stale");
  assert.equal(h.fsFiles.size, 1);

  const result = await h.api.openPrivateExportFile({
    bytes: pdfBytes,
    filename: "../../Invoice 42",
    mimeType: "application/pdf; charset=utf-8",
    title: "GST Tax Invoice",
  });
  assert.deepEqual(result, { filename: "Invoice_42.pdf", method: "preview" });
  assert.equal(h.shareCalls.length, 0);
  assert.equal(h.previewCalls.length, 1);
  assert.deepEqual(h.previewCalls[0].options, {
    mimeType: "application/pdf",
    title: "GST Tax Invoice",
  });
  // Only the single active handoff file exists on disk; older file was deleted
  assert.equal(h.fsFiles.size, 1);
  const [[activeUri, storedBytes]] = [...h.fsFiles.entries()];
  assert.ok(
    activeUri.startsWith(
      `file:///mock-cache/${h.api.PRIVATE_EXPORT_DIR}/11111111-Invoice_42.pdf`,
    ),
  );
  assert.deepEqual(storedBytes, pdfBytes);

  // When Android preview throws (no viewer installed), error is surfaced and file is deleted
  h.setPreviewBehavior("throw");
  await assert.rejects(
    () =>
      h.api.openPrivateExportFile({
        bytes: pdfBytes,
        filename: "order.pdf",
        mimeType: "application/pdf",
      }),
    /Install a compatible PDF or document viewer/i,
  );
  assert.equal(h.fsFiles.size, 0);
  assert.equal(h.shareCalls.length, 0);

  // When File.preview is unavailable on Android, error is surfaced and file is deleted
  h.setPreviewBehavior("absent");
  await assert.rejects(
    () =>
      h.api.openPrivateExportFile({
        bytes: pdfBytes,
        filename: "order.pdf",
        mimeType: "application/pdf",
      }),
    /Install a PDF or document viewer/i,
  );
  assert.equal(h.fsFiles.size, 0);
});

test("iOS openPrivateExportFile tries Quick Look preview first, falls back to Share.share when unsupported, and cleans up on failure", async () => {
  const h = createHarness("ios");
  const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);

  // 1. iOS Quick Look preview succeeds
  const quickLook = await h.api.openPrivateExportFile({
    bytes: docxBytes,
    filename: "MSA",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  assert.deepEqual(quickLook, { filename: "MSA.docx", method: "preview" });
  assert.equal(h.previewCalls.length, 1);
  assert.equal(h.shareCalls.length, 0);
  assert.equal(h.fsFiles.size, 1);

  // 2. iOS Quick Look throws -> falls back cleanly to Share.share with file URI
  h.setPreviewBehavior("throw");
  const fallback = await h.api.openPrivateExportFile({
    bytes: docxBytes,
    filename: "Schedule.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    title: "Contract Schedule",
    message: "Exported Schedule",
  });
  assert.deepEqual(fallback, { filename: "Schedule.docx", method: "share" });
  assert.equal(h.shareCalls.length, 1);
  assert.equal(h.shareCalls[0].title, "Contract Schedule");
  assert.equal(h.shareCalls[0].message, "Exported Schedule");
  assert.ok(
    h.shareCalls[0].url?.includes(
      `${h.api.PRIVATE_EXPORT_DIR}/11111112-Schedule.docx`,
    ),
  );
  assert.equal(h.fsFiles.size, 1);

  // 3. iOS Share fallback also throws -> deletes staged file and rethrows
  h.setShareShouldThrow(true);
  await assert.rejects(
    () =>
      h.api.openPrivateExportFile({
        bytes: docxBytes,
        filename: "Broken.docx",
        mimeType: "application/octet-stream",
      }),
    /Share sheet/,
  );
  assert.equal(h.fsFiles.size, 0);
});

test("openPrivateExportFile supports dependency injection, handles write failure and unsupported platform cleanly", async () => {
  const h = createHarness("web");
  const bytes = new Uint8Array([1, 2, 3]);

  // Unsupported platform refuses and deletes staged file
  await assert.rejects(
    () =>
      h.api.openPrivateExportFile({
        bytes,
        filename: "brief.pdf",
        mimeType: "application/pdf",
      }),
    /only supported on Android and iOS/i,
  );
  assert.equal(h.fsFiles.size, 0);

  // Write failure cleans up and propagates error
  h.setPlatform("android");
  h.setWriteShouldThrow(true);
  await assert.rejects(
    () =>
      h.api.openPrivateExportFile({
        bytes,
        filename: "brief.pdf",
        mimeType: "application/pdf",
      }),
    /ENOSPC/,
  );
  assert.equal(h.fsFiles.size, 0);
  h.setWriteShouldThrow(false);

  // Explicit deps injection works independently of ambient mocks
  const injectedLog: string[] = [];
  const deps: PrivateExportDeps = {
    platformOS: "ios",
    cacheDirectory: "custom-cache",
    createPrefix: () => "custom!@#prefix",
    createDirectory: (_base, name) => {
      injectedLog.push(`dir:${name}`);
      return {
        exists: false,
        create: () => injectedLog.push("dir:create"),
        delete: () => injectedLog.push("dir:delete"),
        list: () => [],
      };
    },
    createFile: (_dir, name) => {
      injectedLog.push(`file:${name}`);
      return {
        uri: `file:///custom/${name}`,
        exists: true,
        write: async () => {
          injectedLog.push("file:write");
        },
        delete: () => {
          injectedLog.push("file:delete");
        },
        preview: undefined,
      };
    },
    share: async (content) => {
      injectedLog.push(`share:${content.url}`);
    },
  };
  const injected = await h.api.openPrivateExportFile(
    { bytes, filename: "memo.txt", mimeType: "text/plain" },
    deps,
  );
  assert.deepEqual(injected, { filename: "memo.txt", method: "share" });
  assert.deepEqual(injectedLog, [
    "dir:caseops-private-exports-v1",
    "dir:create",
    "file:customprefix-memo.txt",
    "file:write",
    "share:file:///custom/customprefix-memo.txt",
  ]);
});

test("purgePrivateExportTemps deletes current export dir and all 6 legacy dirs safely, including fallback per-entry deletion", () => {
  const h = createHarness("android");
  h.seedDirFile(h.api.PRIVATE_EXPORT_DIR, "active.pdf", "pdf");
  for (const legacy of h.api.LEGACY_EXPORT_DIRS) {
    h.seedDirFile(legacy, "old.pdf", "legacy");
  }
  assert.equal(h.fsFiles.size, 7);

  // Force one directory to fail whole-directory delete so fallback entry cleanup runs
  h.setFailDirDeleteNames(["caseops-billing-pdfs"]);
  h.api.purgePrivateExportTemps();
  assert.equal(h.fsFiles.size, 0);
  assert.equal(h.fsDirs.has(`file:///mock-cache/${h.api.PRIVATE_EXPORT_DIR}`), false);
  for (const legacy of h.api.LEGACY_EXPORT_DIRS) {
    if (legacy === "caseops-billing-pdfs") {
      // Directory remained after dir.delete() threw, but its child file was removed
      assert.equal(h.fsFiles.has(`file:///mock-cache/${legacy}/old.pdf`), false);
    } else {
      assert.equal(h.fsDirs.has(`file:///mock-cache/${legacy}`), false);
    }
  }

  // Never throws even when both directory and entry deletion fail
  h.seedDirFile("caseops-billing-pdfs", "locked.pdf", "locked");
  h.setFailEntryDelete(true);
  assert.doesNotThrow(() => h.api.purgePrivateExportTemps());
});

test("private-export covers defensive non-string inputs, prefix fallback, non-existent/throwing file cleanup, and failing dir listing/creation", async () => {
  const h = createHarness("ios");
  const { sanitizeExportFilename, openPrivateExportFile, purgePrivateExportTemps } = h.api;

  // Non-string raw filename, long/non-alphanumeric fallbackExt, and dot-only truncated stem fallback
  assert.equal(
    sanitizeExportFilename(null as unknown as string, "..!!!ABCDEFGHIJKLMNOP"),
    "document.abcdefghijkl",
  );
  assert.equal(
    sanitizeExportFilename("...pdf", "pdf"),
    "pdf.pdf",
  );
  assert.equal(
    sanitizeExportFilename(`${".".repeat(5)}${"a".repeat(200)}`, "txt"),
    `${"a".repeat(116)}.txt`,
  );

  // Non-Uint8Array bytes rejected before touching disk
  await assert.rejects(
    () =>
      openPrivateExportFile({
        bytes: "not-bytes" as unknown as Uint8Array,
        filename: "bad.pdf",
        mimeType: "application/pdf",
      }),
    /empty/i,
  );

  // Non-string mimeType defaults to application/octet-stream, punctuation-only prefix falls back to "exp",
  // and safeDeleteFile handles exists=false and throwing delete() without masking the root error
  const seenNames: string[] = [];
  const baseDeps = (existsOnFail: boolean, throwDelete: boolean): PrivateExportDeps => ({
    platformOS: "web",
    cacheDirectory: "cache",
    createPrefix: () => "!!!",
    createDirectory: () => ({
      exists: true,
      create: () => {},
      delete: () => {},
      list: () => {
        throw new Error("list failed");
      },
    }),
    createFile: (_dir, name) => {
      seenNames.push(name);
      return {
        uri: `file:///cache/${name}`,
        exists: existsOnFail,
        write: async () => {},
        delete: () => {
          if (throwDelete) throw new Error("delete failed");
        },
      };
    },
  });

  await assert.rejects(
    () =>
      openPrivateExportFile(
        {
          bytes: new Uint8Array([1]),
          filename: "report",
          mimeType: null as unknown as string,
        },
        baseDeps(false, false),
      ),
    /only supported on Android and iOS/i,
  );
  await assert.rejects(
    () =>
      openPrivateExportFile(
        {
          bytes: new Uint8Array([1]),
          filename: "report",
          mimeType: "application/pdf",
        },
        baseDeps(true, true),
      ),
    /only supported on Android and iOS/i,
  );
  assert.deepEqual(seenNames, ["exp-report", "exp-report.pdf"]);

  // purgePrivateExportTemps swallows createDirectory errors cleanly
  assert.doesNotThrow(() =>
    purgePrivateExportTemps({
      cacheDirectory: "cache",
      createDirectory: () => {
        throw new Error("cache unavailable");
      },
    }),
  );
});

