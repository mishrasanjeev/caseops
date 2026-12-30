import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { Platform, Share } from "react-native";

export const PRIVATE_EXPORT_DIR = "caseops-private-exports-v1";
export const LEGACY_EXPORT_DIRS = [
  "caseops-billing-pdfs",
  "caseops-rendition-pdfs",
  "caseops-matter-invoices",
  "caseops-contract-files",
  "caseops-notice-files",
  "caseops-court-orders",
] as const;

const MAX_EXPORT_FILENAME_LENGTH = 120;

const MIME_TO_FALLBACK_EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/msword": "doc",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/markdown": "md",
  "text/x-markdown": "md",
  "image/png": "png",
  "image/jpeg": "jpg",
};

export type PrivateExportDirLike = {
  exists: boolean;
  create: (options?: { intermediates?: boolean; idempotent?: boolean }) => void;
  delete: () => void;
  list: () => Array<{ delete: () => void }>;
};

export type PrivateExportFileLike = {
  uri: string;
  exists: boolean;
  write: (content: Uint8Array) => Promise<void> | void;
  delete: () => void;
  preview?: (options?: { mimeType?: string; title?: string }) => Promise<void>;
};

export type PrivateExportDeps = {
  platformOS?: string;
  cacheDirectory?: unknown;
  createDirectory?: (base: unknown, name: string) => PrivateExportDirLike;
  createFile?: (
    dir: PrivateExportDirLike,
    name: string,
  ) => PrivateExportFileLike;
  share?: (content: {
    title?: string;
    message?: string;
    url?: string;
  }) => Promise<unknown>;
  createPrefix?: () => string;
};

export function sanitizeExportFilename(
  raw: string,
  fallbackExt?: string,
): string {
  const cleanExt =
    typeof fallbackExt === "string"
      ? fallbackExt
          .trim()
          .replace(/^\.+/, "")
          .replace(/[^a-zA-Z0-9]+/g, "")
          .toLowerCase()
          .slice(0, 12)
      : "";

  const noControl = (typeof raw === "string" ? raw : "")
    .replace(/[\x00-\x1f\x7f]+/g, "")
    .trim()
    .replace(/[/\\]+$/g, "");
  const segments = noControl.split(/[/\\]+/);
  const leaf = segments[segments.length - 1] ?? "";
  const sanitized = leaf
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+|\.+$/g, "");

  let stem = sanitized;
  let ext = cleanExt;
  const dotIndex = sanitized.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < sanitized.length - 1) {
    const candidateExt = sanitized.slice(dotIndex + 1);
    if (/^[a-zA-Z0-9]{1,12}$/.test(candidateExt)) {
      stem = sanitized.slice(0, dotIndex);
      ext = candidateExt.toLowerCase();
    }
  }

  stem = stem.replace(/\.+$/g, "");
  if (!stem || stem === "." || stem === "..") {
    stem = "document";
  }

  const maxStemLength = Math.max(
    1,
    MAX_EXPORT_FILENAME_LENGTH - (ext ? ext.length + 1 : 0),
  );
  const boundedStem =
    stem.slice(0, maxStemLength).replace(/\.+$/g, "") || "document";
  return ext ? `${boundedStem}.${ext}` : boundedStem;
}

function fallbackExtForMime(mimeType: string): string | undefined {
  return Object.hasOwn(MIME_TO_FALLBACK_EXT, mimeType)
    ? MIME_TO_FALLBACK_EXT[mimeType]
    : undefined;
}

function defaultCreateDirectory(
  base: unknown,
  name: string,
): PrivateExportDirLike {
  return new Directory(base as Directory, name);
}

function defaultCreateFile(
  dir: PrivateExportDirLike,
  name: string,
): PrivateExportFileLike {
  return new File(dir as unknown as Directory, name);
}

function defaultPrefix(): string {
  return Crypto.randomUUID().replace(/-/g, "").slice(0, 8);
}

function safeDeleteEntry(entry: { delete: () => void }): void {
  try {
    entry.delete();
  } catch {
    // Best-effort cleanup of temporary private export files.
  }
}

function safeDeleteFile(file: PrivateExportFileLike): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // Best-effort cleanup when a handoff or write fails.
  }
}

function clearDirectory(dir: PrivateExportDirLike, removeDir: boolean): void {
  try {
    if (!dir.exists) return;
    if (removeDir) {
      try {
        dir.delete();
        return;
      } catch {
        // Fall back to per-entry cleanup if removing the directory itself fails.
      }
    }
    for (const entry of dir.list()) {
      safeDeleteEntry(entry);
    }
  } catch {
    // Best-effort cleanup when cache storage is temporarily unavailable.
  }
}

export async function openPrivateExportFile(
  input: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    title?: string;
    message?: string;
  },
  deps?: PrivateExportDeps,
): Promise<{ filename: string; method: "preview" | "share" }> {
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength <= 0) {
    throw new Error("The exported file was empty and could not be opened.");
  }

  const normalizedMime =
    (typeof input.mimeType === "string"
      ? input.mimeType.split(";", 1)[0].trim().toLowerCase()
      : "") || "application/octet-stream";
  const safeName = sanitizeExportFilename(
    input.filename,
    fallbackExtForMime(normalizedMime),
  );
  const platformOS = deps?.platformOS ?? Platform.OS;
  const cacheDirectory = deps?.cacheDirectory ?? Paths.cache;
  const createDirectory = deps?.createDirectory ?? defaultCreateDirectory;
  const createFile = deps?.createFile ?? defaultCreateFile;
  const shareFn =
    deps?.share ??
    ((content: { title?: string; message?: string; url?: string }) =>
      Share.share(content as Parameters<typeof Share.share>[0]));
  const rawPrefix = (deps?.createPrefix ?? defaultPrefix)();
  const safePrefix =
    rawPrefix.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 24) || "exp";

  const exportDir = createDirectory(cacheDirectory, PRIVATE_EXPORT_DIR);
  clearDirectory(exportDir, false);
  if (!exportDir.exists) {
    exportDir.create({ intermediates: true, idempotent: true });
  }

  const targetFile = createFile(exportDir, `${safePrefix}-${safeName}`);
  try {
    await targetFile.write(input.bytes);
  } catch (error) {
    safeDeleteFile(targetFile);
    throw error;
  }

  const previewOptions = {
    mimeType: normalizedMime,
    ...(input.title ? { title: input.title } : {}),
  };

  if (platformOS === "android") {
    if (typeof targetFile.preview !== "function") {
      safeDeleteFile(targetFile);
      throw new Error(
        "No compatible viewer is available to open this file on this device. Install a PDF or document viewer app and try again.",
      );
    }
    try {
      await targetFile.preview(previewOptions);
      return { filename: safeName, method: "preview" };
    } catch {
      safeDeleteFile(targetFile);
      throw new Error(
        "No installed app could open this file. Install a compatible PDF or document viewer and try again.",
      );
    }
  }

  if (platformOS === "ios") {
    if (typeof targetFile.preview === "function") {
      try {
        await targetFile.preview(previewOptions);
        return { filename: safeName, method: "preview" };
      } catch {
        // Fall back to iOS Share sheet when Quick Look cannot preview this file.
      }
    }
    try {
      await shareFn({
        title: input.title || safeName,
        message: input.message || safeName,
        url: targetFile.uri,
      });
      return { filename: safeName, method: "share" };
    } catch (error) {
      safeDeleteFile(targetFile);
      throw error;
    }
  }

  safeDeleteFile(targetFile);
  throw new Error(
    "Opening exported files is only supported on Android and iOS.",
  );
}

export function purgePrivateExportTemps(
  deps?: Pick<PrivateExportDeps, "cacheDirectory" | "createDirectory">,
): void {
  const cacheDirectory = deps?.cacheDirectory ?? Paths.cache;
  const createDirectory = deps?.createDirectory ?? defaultCreateDirectory;
  for (const dirName of [PRIVATE_EXPORT_DIR, ...LEGACY_EXPORT_DIRS]) {
    try {
      const dir = createDirectory(cacheDirectory, dirName);
      clearDirectory(dir, true);
    } catch {
      // Best-effort purge across all export directories.
    }
  }
}
