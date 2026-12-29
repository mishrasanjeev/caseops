import {
  apiRequest,
  fetchBlobWithTimeout,
  getCsrfHeaders,
  refreshAccessToken,
  type FetchedBlob,
} from "./client";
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

async function throwDownloadApiError(response: FetchedBlob): Promise<never> {
  let detail = `Download failed (${response.status}).`;
  let parsed: unknown = null;
  let problemType: string | null = null;
  try {
    parsed = JSON.parse(await response.blob.text());
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      if (typeof record.detail === "string") {
        detail = record.detail;
      }
      if (typeof record.type === "string" && record.type.length > 0) {
        problemType = record.type;
      }
    }
  } catch {
    /* ignore non-JSON download errors */
  }
  throw new ApiError(response.status, detail, parsed, problemType);
}

export async function downloadApiFileWithPost(
  path: string,
  body: unknown,
  fallbackName: string,
): Promise<void> {
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const serializedBody = JSON.stringify(body);
  const send = () =>
    fetchBlobWithTimeout(url, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "*/*",
        "Content-Type": "application/json",
        ...getCsrfHeaders(),
      },
      body: serializedBody,
    });
  let response = await send();
  if (response.status === 401) {
    const freshToken = await refreshAccessToken();
    if (freshToken) {
      response = await send();
    }
  }
  if (!response.ok) {
    await throwDownloadApiError(response);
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
  const fetchOnce = async (): Promise<FetchedBlob | null> => {
    let receivedHeaders = false;
    try {
      return await fetchBlobWithTimeout(
        url,
        {
          credentials: "include",
          headers: { Accept: "*/*" },
        },
        undefined,
        () => {
          receivedHeaders = true;
        },
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      // Hand an unreachable request to the browser; a body that failed after
      // headers is reported, not silently retried.
      if (!receivedHeaders && startBrowserDownload(url, fallbackName)) {
        return null;
      }
      if (err instanceof NetworkError) throw err;
      throw new NetworkError(
        "Could not reach the workspace API. Check your connection and try again.",
        err,
      );
    }
  };
  let response = await fetchOnce();
  if (!response) return;
  if (response.status === 401) {
    const freshToken = await refreshAccessToken();
    if (freshToken) {
      response = await fetchOnce();
      if (!response) return;
    }
  }
  if (!response.ok) {
    await throwDownloadApiError(response);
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
