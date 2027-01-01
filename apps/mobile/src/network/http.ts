import { checkedClientMetadata } from "./client-version.ts";

export type JsonFetch = (input: string, init: RequestInit) => Promise<Response>;
export type NativeTransportAdmission = {
  admit: (path: string, method: string) => void;
  incompatible: (body: unknown) => void;
};
export type ExpoFetchFunction = (
  input: string,
  init: NonNullable<Parameters<typeof import("expo/fetch").fetch>[1]>,
) => Promise<Response>;

export function createExpoFetchAdapter(fetcher: ExpoFetchFunction): JsonFetch {
  return (input, init) => {
    if (
      init.credentials !== "omit" ||
      init.redirect !== "error" ||
      init.cache !== "no-store"
    )
      throw new Error(
        "Native fetch requires omitted cookies, refused redirects and no-store requests.",
      );
    const headers = new Headers(init.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("Pragma", "no-cache");
    // Expo 58 does not implement RequestInit.cache. Forward only SDK-supported
    // options and preserve the explicit cache headers; do not cast its response.
    return fetcher(input, {
      method: init.method,
      body: init.body,
      headers,
      credentials: "omit",
      redirect: "error",
      signal: init.signal ?? undefined,
    });
  };
}
export type BytesRequestOptions = {
  signal?: AbortSignal;
  maxBytes: number;
  rangeProbe?: boolean;
  method?: "GET" | "POST";
  body?: Record<string, unknown>;
};
export type BytesResponse = {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  status: number;
  contentRange: string | null;
  cacheControl: string | null;
};
export const MAX_PRIVATE_BYTES = 50 * 1024 * 1024;
export const MAX_PRIVATE_POST_BODY_BYTES = 4096;

export function checkedBytesRequest(
  path: string,
  options: BytesRequestOptions,
  clientPlatform?: unknown,
): void {
  checkedApiPath(path);
  const uuid =
    "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
  const isMatterAttachment = new RegExp(
    `^/api/matters/${uuid}/attachments/${uuid}/download(?:\\?inline=true)?$`,
  ).test(path);
  const isMatterRenditionPdf = new RegExp(
    `^/api/matters/${uuid}/attachments/${uuid}/renditions/${uuid}/download$`,
  ).test(path);
  const isMatterInvoicePdf = new RegExp(
    `^/api/matters/${uuid}/invoices/${uuid}/download$`,
  ).test(path);
  const isCaseTrackingSource = new RegExp(
    `^/api/case-tracking/bookmarks/${uuid}/updates/${uuid}/source(?:\\?inline=true)?$`,
  ).test(path);
  const isNoticeAttachment = new RegExp(
    `^/api/notices/${uuid}/download$`,
  ).test(path);
  const isContractAttachment = new RegExp(
    `^/api/contracts/${uuid}/attachments/${uuid}/(?:download|preview)$`,
  ).test(path);
  const isBillingPdf = new RegExp(
    `^/api/billing/invoices/${uuid}/(?:download|receipt)$`,
  ).test(path);
  const isMatterBulkTemplate =
    /^\/api\/matters\/(?:imports|bulk-update)\/template\?format=(?:csv|xlsx)$/.test(
      path,
    );
  const isMatterImportErrors = new RegExp(
    `^/api/matters/imports/${uuid}/errors$`,
  ).test(path);
  const isIpDocument = new RegExp(
    `^/api/ip/documents/${uuid}/versions/\\d+/download$`,
  ).test(path);
  const isCauseListPdf = path === "/api/cause-lists/download";
  if (isBillingPdf) {
    if (clientPlatform !== "android") {
      throw new Error(
        "Billing invoice and receipt PDF downloads are only allowed on Android.",
      );
    }
  } else if (
    !isMatterAttachment &&
    !isMatterRenditionPdf &&
    !isMatterInvoicePdf &&
    !isCaseTrackingSource &&
    !isNoticeAttachment &&
    !isContractAttachment &&
    !isMatterBulkTemplate &&
    !isMatterImportErrors &&
    !isIpDocument &&
    !isCauseListPdf
  ) {
    throw new Error(
      "Only an exact private CaseOps download path is allowed.",
    );
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new Error(
      "A bounded private byte request is required (maximum 50 MiB).",
    );
  }
  if (isCauseListPdf) {
    const allowedKeys = ["signal", "maxBytes", "method", "body"];
    if (
      Object.keys(options).some((key) => !allowedKeys.includes(key)) ||
      options.method !== "POST" ||
      !options.body ||
      typeof options.body !== "object" ||
      Array.isArray(options.body)
    ) {
      throw new Error(
        "Cause list PDF export requires a bounded POST JSON payload.",
      );
    }
    let serialized = "";
    try {
      serialized = JSON.stringify(options.body);
    } catch {
      throw new Error(
        "Cause list PDF export requires a serializable JSON payload.",
      );
    }
    if (
      !serialized ||
      new TextEncoder().encode(serialized).byteLength > MAX_PRIVATE_POST_BODY_BYTES
    ) {
      throw new Error(
        "Cause list PDF export payload exceeds the 4 KiB request limit.",
      );
    }
  } else if (
    Object.keys(options).some(
      (key) => !["signal", "maxBytes", "rangeProbe"].includes(key),
    ) ||
    (options.rangeProbe !== undefined &&
      typeof options.rangeProbe !== "boolean")
  ) {
    throw new Error(
      "A bounded private byte request is required (maximum 50 MiB).",
    );
  }
  if (
    !Number.isSafeInteger(options.maxBytes) ||
    options.maxBytes < 1 ||
    options.maxBytes > MAX_PRIVATE_BYTES
  )
    throw new Error(
      "A bounded private byte request is required (maximum 50 MiB).",
    );
}

export type DocxPreviewRequestOptions = {
  signal?: AbortSignal;
  maxBytes: number;
};
export type DocxPreviewResponse = {
  value: unknown;
  cacheControl: string | null;
};
export const MAX_DOCX_PREVIEW_BYTES = 1024 * 1024;

export function checkedDocxPreviewRequest(
  path: string,
  options: DocxPreviewRequestOptions,
): void {
  checkedApiPath(path);
  const uuid =
    "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
  if (
    !new RegExp(
      `^/api/matters/${uuid}/attachments/${uuid}/preview$`,
    ).test(path)
  )
    throw new Error(
      "Only an exact private Matter DOCX preview path is allowed.",
    );
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    Object.keys(options).some((key) => !["signal", "maxBytes"].includes(key)) ||
    !Number.isSafeInteger(options.maxBytes) ||
    options.maxBytes < 1 ||
    options.maxBytes > MAX_DOCX_PREVIEW_BYTES
  )
    throw new Error(
      "A bounded private DOCX preview request is required (maximum 1 MiB).",
    );
}

function abortedRead(): MobileApiError {
  return new MobileApiError(
    "The private response was cancelled or did not finish before the deadline.",
    0,
    "request_aborted",
  );
}

// Also bound non-cooperating injected transports/readers. Late data is disposed
// instead of escaping after the caller has already abandoned the operation.
function abortable<T>(
  work: Promise<T>,
  signal: AbortSignal,
  discard: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const abort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      reject(abortedRead());
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    work.then(
      (value) => {
        if (settled) {
          discard(value);
          return;
        }
        settled = true;
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        if (!settled) {
          settled = true;
          reject(error);
        }
      },
    );
  });
}

function cancelBody(body: ReadableStream<Uint8Array> | null): void {
  try {
    void body?.cancel().catch(() => {});
  } catch {
    /* Abort still owns native cancellation. */
  }
}

export const MAX_MOBILE_JSON_TIMEOUT_MS = 90_000;
const DEFAULT_MOBILE_TIMEOUT_MS = 20_000;
const DEFAULT_PRIVATE_BYTES_TIMEOUT_MS = 120_000;
const MAX_PROBLEM_JSON_BYTES = 4096;

async function readBoundedProblemJson(
  response: Response,
  signal: AbortSignal,
  deadlineAt: number,
): Promise<Record<string, unknown> | null> {
  const rawType = response.headers.get("Content-Type");
  if (
    !rawType ||
    !rawType.split(";", 1)[0].trim().toLowerCase().includes("json")
  ) {
    return null;
  }
  const lengthHeader = response.headers.get("Content-Length");
  if (lengthHeader !== null) {
    if (
      !/^(0|[1-9]\d*)$/.test(lengthHeader) ||
      Number(lengthHeader) > MAX_PROBLEM_JSON_BYTES
    ) {
      return null;
    }
  }
  if (!response.body) return null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const chunks: Uint8Array[] = [];
  let total = 0;
  let output: Uint8Array | undefined;
  try {
    reader = response.body.getReader();
    while (true) {
      if (signal.aborted || Date.now() >= deadlineAt) return null;
      const chunk = await abortable(reader.read(), signal, (late) => {
        if (!late.done && late.value instanceof Uint8Array) late.value.fill(0);
      });
      if (chunk.done) break;
      if (!(chunk.value instanceof Uint8Array)) return null;
      const value = chunk.value;
      try {
        if (value.byteLength > MAX_PROBLEM_JSON_BYTES - total) return null;
        const copy = new Uint8Array(value.byteLength);
        copy.set(value);
        chunks.push(copy);
        total += value.byteLength;
      } finally {
        value.fill(0);
      }
    }
    if (total === 0) return null;
    output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(output);
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    output?.fill(0);
    for (const chunk of chunks) chunk.fill(0);
    if (reader) {
      try {
        void reader.cancel().catch(() => {});
      } catch {
        /* Already closed. */
      }
      try {
        reader.releaseLock();
      } catch {
        /* A pending cancellation owns cleanup. */
      }
    }
  }
}

function classifyPrivate403Error(
  problem: Record<string, unknown> | null,
  fallbackCode: "private_bytes_rejected" | "private_preview_rejected",
): MobileApiError {
  if (problem) {
    const rawDetail = problem.detail;
    const detailObj =
      rawDetail && typeof rawDetail === "object" && !Array.isArray(rawDetail)
        ? (rawDetail as Record<string, unknown>)
        : null;
    const parsedCode =
      typeof problem.code === "string"
        ? problem.code
        : detailObj &&
            typeof detailObj.code === "string" &&
            /^[a-z0-9_]+$/.test(detailObj.code)
          ? detailObj.code
          : typeof problem.type === "string" &&
              /^[a-z0-9_]+$/.test(problem.type)
            ? problem.type
            : null;
    const detailText =
      typeof rawDetail === "string" && rawDetail.trim()
        ? rawDetail.trim()
        : detailObj &&
            typeof detailObj.message === "string" &&
            detailObj.message.trim()
          ? detailObj.message.trim()
          : typeof problem.message === "string" && problem.message.trim()
            ? problem.message.trim()
            : "";

    if (parsedCode === "native_mfa_required") {
      return new MobileApiError(
        detailText
          ? detailText.slice(0, 600)
          : "Multi-factor authentication is required. Sign in again.",
        403,
        "native_mfa_required",
      );
    }
    if (
      (parsedCode !== null && parsedCode.includes("step_up")) ||
      /step-up/i.test(detailText) ||
      detailText.includes("Purpose:")
    ) {
      const code =
        parsedCode !== null && parsedCode.includes("step_up")
          ? parsedCode
          : "mfa_step_up_required";
      return new MobileApiError(
        detailText
          ? detailText.slice(0, 600)
          : "Complete MFA step-up verification to access this file.",
        403,
        code,
      );
    }
  }
  return new MobileApiError(
    "You no longer have access to this file.",
    403,
    fallbackCode,
  );
}

export type MobileRequestInit = RequestInit & {
  timeoutMs?: number;
};

export class MobileApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly outcome: "rejected" | "unknown" = "rejected",
    public readonly timedOut: boolean = false,
  ) {
    super(message);
    this.name = "MobileApiError";
  }
}

export function checkedOrigin(value: string, development: boolean): string {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]", "10.0.2.2"].includes(
    url.hostname,
  );
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(
      "The API setting must be an origin, without credentials or a path.",
    );
  }
  if (
    url.protocol !== "https:" &&
    !(development && local && url.protocol === "http:")
  ) {
    throw new Error(
      "CaseOps requires HTTPS. Only local development may use HTTP.",
    );
  }
  return url.origin;
}

export function checkedApiPath(path: string): string {
  if (
    !path.startsWith("/api/") ||
    path.includes("\\") ||
    /[\r\n#]/.test(path)
  ) {
    throw new Error("Only same-origin CaseOps API paths are allowed.");
  }
  const parsed = new URL(path, "https://caseops.invalid");
  if (
    parsed.origin !== "https://caseops.invalid" ||
    !parsed.pathname.startsWith("/api/")
  ) {
    throw new Error("The API path is outside the CaseOps application.");
  }
  if (/^\/api\/(portal(\/|$)|platform([/-]|$))/.test(parsed.pathname)) {
    throw new Error(
      "This app uses the tenant account, not the portal or platform realm.",
    );
  }
  return path;
}

export class JsonTransport {
  readonly origin: string;
  private readonly client: Readonly<{ platform: unknown; version: unknown }>;
  constructor(
    origin: string,
    development: boolean,
    private readonly automated: boolean,
    client: { platform: unknown; version: unknown },
    private readonly fetcher: JsonFetch = fetch,
    private readonly timeoutMs = 20_000,
    private readonly admission?: NativeTransportAdmission,
  ) {
    this.origin = checkedOrigin(origin, development);
    this.client = Object.freeze({ ...client });
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
      throw new Error("Invalid request deadline.");
  }

  private admit(path: string, method: string, dispatched = false) {
    try {
      this.admission?.admit(path, method);
    } catch (error) {
      if (
        dispatched &&
        !["GET", "HEAD", "OPTIONS"].includes(method) &&
        error instanceof MobileApiError
      )
        throw new MobileApiError(
          error.message,
          error.status,
          error.code,
          "unknown",
        );
      throw error;
    }
  }

  get clientPlatform(): "android" | "ios" {
    return checkedClientMetadata(this.client).platform;
  }

  async requestBytes(
    path: string,
    options: BytesRequestOptions,
    accessToken: string,
  ): Promise<BytesResponse> {
    const client = checkedClientMetadata(this.client);
    checkedBytesRequest(path, options, client.platform);
    const method = options.method === "POST" ? "POST" : "GET";
    this.admit(path, method);
    if (!accessToken)
      throw new MobileApiError(
        "Sign in to continue.",
        401,
        "native_session_missing",
      );
    const { maxBytes, rangeProbe = false } = options;
    const controller = new AbortController();
    const supplied = options.signal;
    const forwardAbort = () => controller.abort();
    supplied?.addEventListener("abort", forwardAbort, { once: true });
    if (supplied?.aborted) controller.abort();
    const byteTimeoutMs =
      !rangeProbe && this.timeoutMs === DEFAULT_MOBILE_TIMEOUT_MS
        ? DEFAULT_PRIVATE_BYTES_TIMEOUT_MS
        : this.timeoutMs;
    const deadline = setTimeout(() => controller.abort(), byteTimeoutMs);
    const deadlineAt = Date.now() + byteTimeoutMs;
    let response: Response | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let output: Uint8Array<ArrayBuffer> | undefined;
    let completed = false;
    try {
      if (controller.signal.aborted) throw abortedRead();
      const headers = new Headers({
        Accept: "application/octet-stream, application/pdf, image/*",
        Authorization: `Bearer ${accessToken}`,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "X-CaseOps-Client": "native",
        "X-CaseOps-Client-Platform": client.platform,
        "X-CaseOps-Client-Version": client.version,
      });
      if (this.automated)
        headers.set("X-CaseOps-Automated-Test", "no-paid-providers");
      if (rangeProbe) headers.set("Range", "bytes=0-0");
      let serializedBody: string | undefined;
      if (method === "POST") {
        headers.set("Content-Type", "application/json");
        serializedBody = JSON.stringify(options.body);
      }
      const url = `${this.origin}${path}`;
      response = await abortable(
        this.fetcher(url, {
          method,
          ...(serializedBody !== undefined ? { body: serializedBody } : {}),
          headers,
          signal: controller.signal,
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
        }),
        controller.signal,
        (late) => cancelBody(late.body),
      );
      if (
        response.redirected ||
        (response.status >= 300 && response.status < 400) ||
        (response.url && response.url !== url)
      )
        throw new MobileApiError(
          "The private source changed location. Reload its record securely.",
          0,
          "unsafe_redirect",
        );
      if (!response.ok) {
        if (response.status === 426) {
          const problem = await readBoundedProblemJson(
            response,
            controller.signal,
            deadlineAt,
          );
          this.admission?.incompatible(problem);
        }
        if (response.status === 403) {
          const problem = await readBoundedProblemJson(
            response,
            controller.signal,
            deadlineAt,
          );
          throw classifyPrivate403Error(problem, "private_bytes_rejected");
        }
        // Never parse an unbounded JSON/HTML error body on this private path.
        throw new MobileApiError(
          "The private file could not be read. Reload its record.",
          response.status,
          "private_bytes_rejected",
        );
      }
      this.admit(path, method, true);
      if (response.status !== (rangeProbe ? 206 : 200))
        throw new MobileApiError(
          "The server returned an unsupported private byte response.",
          response.status,
          "invalid_byte_response",
        );
      const metadata = (name: string, max: number): string | null => {
        const value = response!.headers.get(name);
        if (
          value !== null &&
          (value.length > max || /[\x00-\x1f\x7f]/.test(value))
        )
          throw new MobileApiError(
            "The private response metadata could not be verified.",
            response!.status,
            "invalid_byte_response",
          );
        return value;
      };
      const contentType = metadata("Content-Type", 512);
      const contentRange = metadata("Content-Range", 256);
      const cacheControl = metadata("Cache-Control", 1024);
      if (!contentType?.trim())
        throw new MobileApiError(
          "The private file type was not supplied.",
          response.status,
          "invalid_byte_response",
        );
      const cap = rangeProbe ? 1 : maxBytes;
      const length = metadata("Content-Length", 32);
      let declaredLength: number | null = null;
      if (length !== null) {
        if (
          !/^(0|[1-9]\d*)$/.test(length) ||
          !Number.isSafeInteger(Number(length))
        )
          throw new MobileApiError(
            "The private response length could not be verified.",
            response.status,
            "invalid_byte_response",
          );
        declaredLength = Number(length);
        if (declaredLength > cap)
          throw new MobileApiError(
            "The file exceeds the permitted private-viewing size.",
            response.status,
            "private_bytes_too_large",
          );
      }
      if (rangeProbe) {
        const range = /^bytes 0-0\/([1-9]\d*)$/.exec(contentRange ?? "");
        if (
          !range ||
          !Number.isSafeInteger(Number(range[1])) ||
          (declaredLength !== null && declaredLength !== 1)
        )
          throw new MobileApiError(
            "The source did not return the requested one-byte range.",
            response.status,
            "invalid_byte_range",
          );
      } else if (contentRange !== null) {
        throw new MobileApiError(
          "An unexpected partial private response was returned.",
          response.status,
          "invalid_byte_range",
        );
      }
      if (!response.body)
        throw new MobileApiError(
          "A streaming private response is required.",
          response.status,
          "invalid_byte_response",
        );
      reader = response.body.getReader();
      let size = 0;
      let allocated = 0;
      let tailUsed = 0;
      while (true) {
        if (controller.signal.aborted || Date.now() >= deadlineAt)
          throw abortedRead();
        const chunk = await abortable(
          reader.read(),
          controller.signal,
          (late) => {
            if (!late.done && late.value instanceof Uint8Array)
              late.value.fill(0);
          },
        );
        if (chunk.done) break;
        if (!(chunk.value instanceof Uint8Array))
          throw new MobileApiError(
            "The private stream returned invalid bytes.",
            response.status,
            "invalid_byte_response",
          );
        const value = chunk.value;
        try {
          if (controller.signal.aborted || Date.now() >= deadlineAt)
            throw abortedRead();
          if (value.byteLength > cap - size)
            throw new MobileApiError(
              "The file exceeds the permitted private-viewing size.",
              response.status,
              "private_bytes_too_large",
            );
          size += value.byteLength;
          // Fixed-size slabs bound metadata even if a peer sends tiny chunks.
          let offset = 0;
          while (offset < value.byteLength) {
            let tail = chunks[chunks.length - 1];
            if (!tail || tailUsed === tail.length) {
              tail = new Uint8Array(Math.min(64 * 1024, cap - allocated));
              allocated += tail.length;
              chunks.push(tail);
              tailUsed = 0;
            }
            const length = Math.min(
              tail.length - tailUsed,
              value.byteLength - offset,
            );
            tail.set(value.subarray(offset, offset + length), tailUsed);
            tailUsed += length;
            offset += length;
          }
        } finally {
          value.fill(0);
        }
      }
      if (controller.signal.aborted || Date.now() >= deadlineAt)
        throw abortedRead();
      if (
        (declaredLength !== null && size !== declaredLength) ||
        (rangeProbe && size !== 1)
      )
        throw new MobileApiError(
          "The private response ended with an unexpected byte count.",
          response.status,
          rangeProbe ? "invalid_byte_range" : "invalid_byte_response",
        );
      output = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        const length = Math.min(chunk.length, size - offset);
        output.set(chunk.subarray(0, length), offset);
        offset += length;
      }
      if (controller.signal.aborted || Date.now() >= deadlineAt)
        throw abortedRead();
      this.admit(path, method, true);
      completed = true;
      return {
        bytes: output,
        contentType,
        status: response.status,
        contentRange,
        cacheControl,
      };
    } catch (error) {
      if (error instanceof MobileApiError) throw error;
      throw new MobileApiError(
        "The private file could not be read. Check the connection and reload its record.",
        0,
        controller.signal.aborted ? "request_aborted" : "network_error",
      );
    } finally {
      if (!completed) {
        // Native Expo cancellation is driven by this signal as well as cancel().
        if (reader) {
          try {
            void reader.cancel().catch(() => {});
          } catch {
            /* Already closed. */
          }
        } else if (response) cancelBody(response.body);
        controller.abort();
        output?.fill(0);
      }
      for (const chunk of chunks) chunk.fill(0);
      try {
        reader?.releaseLock();
      } catch {
        /* A pending cancellation owns cleanup. */
      }
      clearTimeout(deadline);
      supplied?.removeEventListener("abort", forwardAbort);
    }
  }

  async requestDocxPreview(
    path: string,
    options: DocxPreviewRequestOptions,
    accessToken: string,
  ): Promise<DocxPreviewResponse> {
    checkedDocxPreviewRequest(path, options);
    const client = checkedClientMetadata(this.client);
    this.admit(path, "GET");
    if (!accessToken)
      throw new MobileApiError(
        "Sign in to continue.",
        401,
        "native_session_missing",
      );
    const cap = options.maxBytes;
    const controller = new AbortController();
    const supplied = options.signal;
    const forwardAbort = () => controller.abort();
    supplied?.addEventListener("abort", forwardAbort, { once: true });
    if (supplied?.aborted) controller.abort();
    const deadline = setTimeout(() => controller.abort(), this.timeoutMs);
    const deadlineAt = Date.now() + this.timeoutMs;
    let response: Response | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let output: Uint8Array<ArrayBuffer> | undefined;
    let completed = false;
    try {
      if (controller.signal.aborted) throw abortedRead();
      const headers = new Headers({
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "X-CaseOps-Client": "native",
        "X-CaseOps-Client-Platform": client.platform,
        "X-CaseOps-Client-Version": client.version,
      });
      if (this.automated)
        headers.set("X-CaseOps-Automated-Test", "no-paid-providers");
      const url = `${this.origin}${path}`;
      response = await abortable(
        this.fetcher(url, {
          method: "GET",
          headers,
          signal: controller.signal,
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
        }),
        controller.signal,
        (late) => cancelBody(late.body),
      );
      if (
        response.redirected ||
        (response.status >= 300 && response.status < 400) ||
        (response.url && response.url !== url)
      )
        throw new MobileApiError(
          "The private source changed location. Reload its record securely.",
          0,
          "unsafe_redirect",
        );
      if (!response.ok) {
        if (response.status === 426) {
          const problem = await readBoundedProblemJson(
            response,
            controller.signal,
            deadlineAt,
          );
          this.admission?.incompatible(problem);
        }
        if (response.status === 403) {
          const problem = await readBoundedProblemJson(
            response,
            controller.signal,
            deadlineAt,
          );
          throw classifyPrivate403Error(problem, "private_preview_rejected");
        }
        throw new MobileApiError(
          "The private DOCX preview could not be read. Reload its record.",
          response.status,
          "private_preview_rejected",
        );
      }
      this.admit(path, "GET", true);
      if (response.status !== 200)
        throw new MobileApiError(
          "The server returned an unsupported private preview response.",
          response.status,
          "invalid_preview_response",
        );
      const metadata = (name: string, max: number): string | null => {
        const value = response!.headers.get(name);
        if (
          value !== null &&
          (value.length > max || /[\x00-\x1f\x7f]/.test(value))
        )
          throw new MobileApiError(
            "The private response metadata could not be verified.",
            response!.status,
            "invalid_preview_response",
          );
        return value;
      };
      const contentType = metadata("Content-Type", 512);
      const cacheControl = metadata("Cache-Control", 1024);
      if (
        !contentType ||
        contentType.split(";", 1)[0].trim().toLowerCase() !== "application/json"
      )
        throw new MobileApiError(
          "The private preview type could not be verified.",
          response.status,
          "invalid_preview_response",
        );
      const length = metadata("Content-Length", 32);
      let declaredLength: number | null = null;
      if (length !== null) {
        if (
          !/^(0|[1-9]\d*)$/.test(length) ||
          !Number.isSafeInteger(Number(length))
        )
          throw new MobileApiError(
            "The private preview length could not be verified.",
            response.status,
            "invalid_preview_response",
          );
        declaredLength = Number(length);
        if (declaredLength > cap)
          throw new MobileApiError(
            "The DOCX preview exceeds the 1 MiB private-viewing limit.",
            response.status,
            "private_bytes_too_large",
          );
      }
      if (!response.body)
        throw new MobileApiError(
          "A streaming private preview response is required.",
          response.status,
          "invalid_preview_response",
        );
      reader = response.body.getReader();
      let size = 0;
      let allocated = 0;
      let tailUsed = 0;
      while (true) {
        if (controller.signal.aborted || Date.now() >= deadlineAt)
          throw abortedRead();
        const chunk = await abortable(
          reader.read(),
          controller.signal,
          (late) => {
            if (!late.done && late.value instanceof Uint8Array)
              late.value.fill(0);
          },
        );
        if (chunk.done) break;
        if (!(chunk.value instanceof Uint8Array))
          throw new MobileApiError(
            "The private stream returned invalid bytes.",
            response.status,
            "invalid_preview_response",
          );
        const value = chunk.value;
        try {
          if (controller.signal.aborted || Date.now() >= deadlineAt)
            throw abortedRead();
          if (value.byteLength > cap - size)
            throw new MobileApiError(
              "The DOCX preview exceeds the 1 MiB private-viewing limit.",
              response.status,
              "private_bytes_too_large",
            );
          size += value.byteLength;
          let offset = 0;
          while (offset < value.byteLength) {
            let tail = chunks[chunks.length - 1];
            if (!tail || tailUsed === tail.length) {
              tail = new Uint8Array(Math.min(64 * 1024, cap - allocated));
              allocated += tail.length;
              chunks.push(tail);
              tailUsed = 0;
            }
            const copyLen = Math.min(
              tail.length - tailUsed,
              value.byteLength - offset,
            );
            tail.set(value.subarray(offset, offset + copyLen), tailUsed);
            tailUsed += copyLen;
            offset += copyLen;
          }
        } finally {
          value.fill(0);
        }
      }
      if (controller.signal.aborted || Date.now() >= deadlineAt)
        throw abortedRead();
      if (declaredLength !== null && size !== declaredLength)
        throw new MobileApiError(
          "The private preview ended with an unexpected byte count.",
          response.status,
          "invalid_preview_response",
        );
      output = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        const copyLen = Math.min(chunk.length, size - offset);
        output.set(chunk.subarray(0, copyLen), offset);
        offset += copyLen;
      }
      let parsed: unknown;
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(output);
        parsed = JSON.parse(text);
      } catch {
        throw new MobileApiError(
          "The private DOCX preview payload could not be verified.",
          response.status,
          "invalid_preview_response",
        );
      }
      if (controller.signal.aborted || Date.now() >= deadlineAt)
        throw abortedRead();
      this.admit(path, "GET", true);
      completed = true;
      return { value: parsed, cacheControl };
    } catch (error) {
      if (error instanceof MobileApiError) throw error;
      throw new MobileApiError(
        "The private DOCX preview could not be read. Check the connection and reload its record.",
        0,
        controller.signal.aborted ? "request_aborted" : "network_error",
      );
    } finally {
      output?.fill(0);
      if (!completed) {
        if (reader) {
          try {
            void reader.cancel().catch(() => {});
          } catch {
            /* Already closed. */
          }
        } else if (response) cancelBody(response.body);
        controller.abort();
      }
      for (const chunk of chunks) chunk.fill(0);
      try {
        reader?.releaseLock();
      } catch {
        /* A pending cancellation owns cleanup. */
      }
      clearTimeout(deadline);
      supplied?.removeEventListener("abort", forwardAbort);
    }
  }

  async request<T>(
    path: string,
    init: MobileRequestInit = {},
    accessToken?: string,
  ): Promise<T> {
    checkedApiPath(path);
    const client = checkedClientMetadata(this.client);
    const { timeoutMs: requestedTimeoutMs, ...fetchInit } = init;
    const method = (fetchInit.method || "GET").toUpperCase();
    this.admit(path, method);
    const mutation = !["GET", "HEAD", "OPTIONS"].includes(method);
    const headers = new Headers(fetchInit.headers);
    if (
      headers.has("Cookie") ||
      headers.has("Authorization") ||
      headers.has("X-CaseOps-Client-Platform") ||
      headers.has("X-CaseOps-Client-Version")
    ) {
      throw new Error("The session owns authentication headers.");
    }
    headers.set("Accept", "application/json");
    headers.set("Cache-Control", "no-store");
    headers.set("X-CaseOps-Client", "native");
    headers.set("X-CaseOps-Client-Platform", client.platform);
    headers.set("X-CaseOps-Client-Version", client.version);
    if (this.automated)
      headers.set("X-CaseOps-Automated-Test", "no-paid-providers");
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    if (typeof fetchInit.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const controller = new AbortController();
    const supplied = fetchInit.signal;
    const forwardAbort = () => controller.abort();
    supplied?.addEventListener("abort", forwardAbort, { once: true });
    if (supplied?.aborted) controller.abort();
    const boundedRequestedTimeout =
      typeof requestedTimeoutMs === "number" &&
      Number.isFinite(requestedTimeoutMs) &&
      requestedTimeoutMs > 0
        ? Math.min(MAX_MOBILE_JSON_TIMEOUT_MS, Math.max(1_000, Math.round(requestedTimeoutMs)))
        : null;
    const timeout =
      typeof FormData !== "undefined" && fetchInit.body instanceof FormData
        ? Math.max(this.timeoutMs, 120_000)
        : (boundedRequestedTimeout ?? this.timeoutMs);
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    try {
      const response = await this.fetcher(`${this.origin}${path}`, {
        ...fetchInit,
        method,
        headers,
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      });
      if (
        response.redirected ||
        (response.url && new URL(response.url).origin !== this.origin)
      ) {
        throw new MobileApiError(
          "The server changed location. Reopen CaseOps securely.",
          0,
          "unsafe_redirect",
          mutation ? "unknown" : "rejected",
        );
      }
      if (response.status !== 426) this.admit(path, method, true);
      if (response.status === 204) return undefined as T;
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        if (response.status === 426) this.admission?.incompatible(null);
        if (controller.signal.aborted) {
          throw new MobileApiError(
            timedOut
              ? mutation
                ? "Request timed out — pull to refresh to check if the server saved your update before retrying."
                : "The server did not finish responding in time. Pull to refresh or try again."
              : mutation
                ? "The save outcome is unknown. Reload the record before submitting anything again."
                : "The response did not finish before the deadline. Reload when connected.",
            0,
            "request_aborted",
            mutation ? "unknown" : "rejected",
            timedOut,
          );
        }
        throw new MobileApiError(
          "The server response could not be read. Reload the record before trying again.",
          response.status,
          "invalid_response",
          mutation ? "unknown" : "rejected",
        );
      }
      if (!response.ok) {
        if (response.status === 426) {
          this.admission?.incompatible(body);
          throw new MobileApiError(
            "The service requires an app compatibility check. Check again before continuing.",
            426,
            "native_client_update_required",
          );
        }
        const problem =
          body && typeof body === "object"
            ? (body as Record<string, unknown>)
            : {};
        const rawDetail = problem.detail;
        const detailObj =
          rawDetail && typeof rawDetail === "object" && !Array.isArray(rawDetail)
            ? (rawDetail as Record<string, unknown>)
            : null;
        const validationList = Array.isArray(rawDetail)
          ? rawDetail
              .map((entry) => {
                if (!entry || typeof entry !== "object") return null;
                const row = entry as Record<string, unknown>;
                const msg = typeof row.msg === "string" ? row.msg.trim() : "";
                if (!msg) return null;
                const loc = Array.isArray(row.loc)
                  ? row.loc
                      .filter(
                        (part) =>
                          typeof part === "string" &&
                          part !== "body" &&
                          part !== "query",
                      )
                      .map((part) => String(part).replaceAll("_", " "))
                      .join(" ")
                  : "";
                return loc ? `${loc}: ${msg}` : msg;
              })
              .filter((part): part is string => Boolean(part))
              .slice(0, 3)
              .join("; ")
          : "";
        const message =
          typeof rawDetail === "string" && rawDetail.trim()
            ? rawDetail.slice(0, 600)
            : detailObj && typeof detailObj.message === "string" && detailObj.message.trim()
              ? detailObj.message.slice(0, 600)
              : validationList
                ? validationList.slice(0, 600)
                : typeof problem.message === "string" && problem.message.trim()
                  ? problem.message.slice(0, 600)
                  : response.status === 403
                    ? "You no longer have access to this work."
                    : "CaseOps could not complete the request.";
        const code =
          typeof problem.code === "string"
            ? problem.code
            : detailObj &&
                typeof detailObj.code === "string" &&
                /^[a-z0-9_]+$/.test(detailObj.code)
              ? detailObj.code
              : typeof problem.type === "string" &&
                  /^[a-z0-9_]+$/.test(problem.type)
                ? problem.type
                : "request_rejected";
        throw new MobileApiError(
          message,
          response.status,
          code,
          "rejected",
          response.status === 408 || response.status === 504,
        );
      }
      this.admit(path, method, true);
      return body as T;
    } catch (error) {
      if (error instanceof MobileApiError) throw error;
      throw new MobileApiError(
        timedOut
          ? mutation
            ? "Request timed out — pull to refresh to check if the server saved your update before retrying."
            : "The server did not finish responding in time. Pull to refresh or try again."
          : mutation
            ? "The save outcome is unknown. Reload the record before submitting anything again."
            : "CaseOps could not be reached. Check your connection and retry.",
        0,
        controller.signal.aborted ? "request_aborted" : "network_error",
        mutation ? "unknown" : "rejected",
        timedOut,
      );
    } finally {
      clearTimeout(deadline);
      supplied?.removeEventListener("abort", forwardAbort);
    }
  }
}
