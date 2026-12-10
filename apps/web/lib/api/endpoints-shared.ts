import { apiRequest, fetchBlobWithTimeout, getCsrfHeaders, type FetchedBlob } from "./client";
import { API_BASE_URL, ApiError, NetworkError } from "./config";
import { fileNameFromDisposition, nameWithExtension, saveBlob } from "@/lib/download";

export type EndpointRequestOptions = {
  signal?: AbortSignal;
};

/**
 * Forward an optional AbortSignal on GET requests while preserving exact
 * single-argument `apiRequest(path)` calls when no signal is supplied.
 */
export function apiGetRequest<TResponse>(
  path: string,
  options?: EndpointRequestOptions,
): Promise<TResponse> {
  return options?.signal
    ? apiRequest<TResponse>(path, { signal: options.signal })
    : apiRequest<TResponse>(path);
}

export async function downloadApiFileWithPost(
  path: string,
  body: unknown,
  fallbackName: string,
): Promise<void> {
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const response = await fetchBlobWithTimeout(url, {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/json",
      ...getCsrfHeaders(),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = `Download failed (${response.status}).`;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(await response.blob.text());
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof (parsed as Record<string, unknown>).detail === "string"
      ) {
        detail = (parsed as Record<string, string>).detail;
      }
    } catch {
      /* ignore non-JSON download errors */
    }
    throw new ApiError(response.status, detail, parsed, null);
  }
  saveDownloadedBlob(response.blob, response.headers, fallbackName);
}

/**
 * Save a fetched file under the server's name (RFC 6266 `filename*` first),
 * else the caller's name; a caller's name without an extension (an IP document
 * display name) takes the extension of the response's content type.
 */
export function saveDownloadedBlob(blob: Blob, headers: Headers, fallbackName: string): void {
  const fallback = nameWithExtension(fallbackName, blob.type, "caseops-download.bin");
  saveBlob(blob, fileNameFromDisposition(headers.get("content-disposition"), fallback));
}

export async function downloadApiFile(path: string, fallbackName: string): Promise<void> {
  const url = path.startsWith("http")
    ? path
    : `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  let response: FetchedBlob;
  let receivedHeaders = false;
  try {
    response = await fetchBlobWithTimeout(url, {
      credentials: "include",
      headers: { Accept: "*/*" },
    }, undefined, () => { receivedHeaders = true; });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    // Hand an unreachable request to the browser; a body that failed after
    // headers is reported, not silently retried.
    if (!receivedHeaders && startBrowserDownload(url, fallbackName)) {
      return;
    }
    if (err instanceof NetworkError) throw err;
    throw new NetworkError(
      "Could not reach the workspace API. Check your connection and try again.",
      err,
    );
  }
  if (!response.ok) {
    let detail = `Download failed (${response.status}).`;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(await response.blob.text());
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof (parsed as Record<string, unknown>).detail === "string"
      ) {
        detail = (parsed as Record<string, string>).detail;
      }
    } catch {
      /* ignore non-JSON download errors */
    }
    throw new ApiError(response.status, detail, parsed, null);
  }
  saveDownloadedBlob(response.blob, response.headers, fallbackName);
}

function startBrowserDownload(url: string, fallbackName: string): boolean {
  if (typeof document === "undefined") return false;
  const a = document.createElement("a");
  a.href = url;
  a.download = fallbackName;
  a.rel = "noopener noreferrer";
  a.target = "_blank";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}
