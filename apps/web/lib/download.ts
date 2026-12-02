/**
 * The one way the web app hands a generated file to the browser.
 *
 * Bug-006 sweep (2026-12-02): call sites built their own `<a download>`; some
 * never attached the anchor to the document and some revoked the object URL
 * in the same tick as `click()`, which Firefox and Safari can turn into a
 * failed or misnamed download. This helper attaches the anchor, clicks it,
 * removes it, and revokes the URL only after the browser has taken the file.
 * It also refuses a file name without an extension, so a saved file always
 * opens in the right application.
 */
const REVOKE_AFTER_MS = 30_000;

export function hasFileExtension(fileName: string): boolean {
  return /\.[a-z0-9]{2,5}$/i.test(fileName.trim());
}

/** Keep a server- or user-supplied name safe for a file system. */
export function safeDownloadName(fileName: string, fallback: string): string {
  const printable = Array.from(fileName, (char) => (char.charCodeAt(0) < 32 ? "-" : char)).join("");
  const cleaned = printable
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  return cleaned && hasFileExtension(cleaned) ? cleaned : fallback;
}

const EXTENSION_FOR_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/zip": "zip",
  "application/json": "json",
  "text/csv": "csv",
  "text/html": "html",
  "text/plain": "txt",
  "image/png": "png",
  "image/jpeg": "jpg",
};

/**
 * A stored or user-supplied name that may lack an extension (a legacy upload, a
 * draft title): kept when it has one, given the content type's extension when it
 * does not, and replaced by `fallback` when neither tells us the file's type.
 */
export function nameWithExtension(
  name: string | null | undefined,
  contentType: string | null | undefined,
  fallback: string,
): string {
  const given = safeDownloadName(name ?? "", "");
  if (given) return given;
  const extension = EXTENSION_FOR_TYPE[(contentType ?? "").split(";", 1)[0].trim().toLowerCase()];
  if (!extension) return fallback;
  const stem = (name ?? "").trim() || fallback.replace(/\.[a-z0-9]{2,5}$/i, "");
  return safeDownloadName(`${stem.slice(0, 140)}.${extension}`, fallback);
}

export function saveBlob(blob: Blob, fileName: string): void {
  if (!hasFileExtension(fileName)) {
    throw new Error(`Download name "${fileName}" has no file extension.`);
  }
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), REVOKE_AFTER_MS);
  }
}

/** The file name from a Content-Disposition header (RFC 6266 `filename*` first). */
export function fileNameFromDisposition(disposition: string | null, fallback: string): string {
  if (disposition) {
    const extended = disposition.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
    if (extended?.[1]) {
      try {
        return safeDownloadName(decodeURIComponent(extended[1].trim().replace(/^"|"$/g, "")), fallback);
      } catch {
        /* fall through to the plain parameter */
      }
    }
    const plain = disposition.match(/filename\s*=\s*"([^"]+)"/i) ?? disposition.match(/filename\s*=\s*([^;]+)/i);
    if (plain?.[1]) return safeDownloadName(plain[1].trim(), fallback);
  }
  return fallback;
}
