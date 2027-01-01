import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkedApiPath,
  checkedBytesRequest,
  checkedDocxPreviewRequest,
  checkedOrigin,
  JsonTransport,
  MobileApiError,
  MAX_DOCX_PREVIEW_BYTES,
  MAX_PRIVATE_BYTES,
  createExpoFetchAdapter,
} from "./http.ts";
import type { JsonFetch } from "./http.ts";

const expoFetchCompatible: typeof import("expo/fetch").fetch extends JsonFetch
  ? true
  : false = true;
test("installed Expo fetch signature is directly assignable to JsonFetch (type-only compatibility)", () => {
  assert.equal(expoFetchCompatible, true);
});
const expoAdapterCompatible: typeof import("expo/fetch").fetch extends Parameters<
  typeof createExpoFetchAdapter
>[0]
  ? true
  : false = true;
test("typed Expo adapter preserves auth/body/signal and omits unsupported native cache option without casts", async () => {
  assert.equal(expoAdapterCompatible, true);
  const signal = new AbortController().signal;
  let calls = 0;
  const adapter = createExpoFetchAdapter(async (url, init) => {
    calls++;
    assert.equal(url, "https://caseops.ai/api/auth/native/refresh");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal("cache" in init, false);
    assert.equal(init.signal, signal);
    assert.equal(init.body, "synthetic-body");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer fixture-token");
    assert.equal(headers.get("Cache-Control"), "no-store");
    assert.equal(headers.get("Pragma"), "no-cache");
    assert.equal(headers.get("X-CaseOps-Automated-Test"), "no-paid-providers");
    return Response.json({ ok: true });
  });
  await adapter("https://caseops.ai/api/auth/native/refresh", {
    method: "POST",
    body: "synthetic-body",
    signal,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    headers: {
      Authorization: "Bearer fixture-token",
      "X-CaseOps-Automated-Test": "no-paid-providers",
    },
  });
  assert.throws(() =>
    adapter("https://caseops.ai/api/auth/me", {
      credentials: "include",
      redirect: "follow",
    }),
  );
  assert.equal(calls, 1);
});

test("only HTTPS or local development origins are accepted", () => {
  assert.equal(
    checkedOrigin("https://caseops.ai", false),
    "https://caseops.ai",
  );
  assert.equal(
    checkedOrigin("http://10.0.2.2:8090", true),
    "http://10.0.2.2:8090",
  );
  for (const origin of [
    "http://caseops.ai",
    "https://user:password@caseops.ai",
    "https://caseops.ai/path",
    "https://caseops.ai?token=a",
    "https://caseops.ai#x",
    "javascript:alert(1)",
  ]) {
    assert.throws(() => checkedOrigin(origin, true));
  }
  assert.throws(() => checkedOrigin("http://localhost:8090", false));
});

test("API path cannot escape origin, realm or traversal", () => {
  assert.equal(checkedApiPath("/api/matters/?q=read"), "/api/matters/?q=read");
  for (const path of [
    "//attacker.test/api/x",
    "https://attacker.test/api/x",
    "/api/../secret",
    "/api/portal/matters",
    "/api/platform/reports",
    "/api\\example",
    "/api/x#secret",
    "/api/x\r\nCookie: a",
  ]) {
    assert.throws(() => checkedApiPath(path), path);
  }
});

test("request owns auth, omits cookies, refuses redirects and carries automated marker", async () => {
  let calls = 0;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (url, init) => {
      calls++;
      assert.equal(url, "https://caseops.ai/api/auth/me");
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      const headers = new Headers(init.headers);
      assert.equal(
        headers.get("X-CaseOps-Automated-Test"),
        "no-paid-providers",
      );
      assert.equal(headers.get("Authorization"), "Bearer fixture-token");
      return Response.json({ ok: true });
    },
  );
  assert.deepEqual(
    await transport.request("/api/auth/me", {}, "fixture-token"),
    { ok: true },
  );
  await assert.rejects(
    transport.request("/api/auth/me", {
      headers: { Authorization: "Bearer attacker" },
    }),
    /session owns/,
  );
  await assert.rejects(
    transport.request("/api/auth/me", {
      headers: { Cookie: "browser=another-principal" },
    }),
    /session owns/,
  );
  assert.equal(calls, 1);
});

test("human mode does not automatically assert an automated request", async () => {
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    false,
    { platform: "ios", version: "0.1.0" },
    async (_url, init) => {
      assert.equal(
        new Headers(init.headers).has("X-CaseOps-Automated-Test"),
        false,
      );
      return Response.json({ ok: true });
    },
  );
  await transport.request("/api/auth/me");
});

test("lost mutation acknowledgement is unknown with no retry", async () => {
  let calls = 0;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => {
      calls++;
      throw new Error("socket closed");
    },
  );
  await assert.rejects(
    transport.request("/api/matters/fixture/notes", {
      method: "POST",
      body: "{}",
    }),
    (error: unknown) =>
      error instanceof MobileApiError && error.outcome === "unknown",
  );
  assert.equal(calls, 1);
});

test("malformed successful mutation response is unknown, not saved", async () => {
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => new Response("not json", { status: 200 }),
  );
  await assert.rejects(
    transport.request("/api/matters/fixture/notes", {
      method: "POST",
      body: "{}",
    }),
    (error: unknown) =>
      error instanceof MobileApiError &&
      error.code === "invalid_response" &&
      error.outcome === "unknown",
  );
});

test("server denial is a rejection, not an unknown save", async () => {
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () =>
      Response.json({ detail: "Matter is disposed." }, { status: 409 }),
  );
  await assert.rejects(
    transport.request("/api/matters/fixture/notes", {
      method: "POST",
      body: "{}",
    }),
    (error: unknown) =>
      error instanceof MobileApiError &&
      error.status === 409 &&
      error.outcome === "rejected" &&
      error.message === "Matter is disposed.",
  );
});

test("pending reads abort under the transport deadline", async () => {
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        );
      }),
    15,
  );
  await assert.rejects(
    transport.request("/api/auth/me"),
    (error: unknown) =>
      error instanceof MobileApiError && error.code === "request_aborted",
  );
});

test("deadline remains active after headers during response body consumption", async () => {
  let headersReturned = false;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (_url, init) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"unfinished":'));
          init.signal?.addEventListener(
            "abort",
            () => controller.error(new Error("body aborted")),
            { once: true },
          );
        },
      });
      headersReturned = true;
      return new Response(stream, { status: 200 });
    },
    15,
  );
  await assert.rejects(
    transport.request("/api/matters/a/notes", { method: "POST", body: "{}" }),
    (error: unknown) =>
      error instanceof MobileApiError &&
      error.code === "request_aborted" &&
      error.outcome === "unknown",
  );
  assert.equal(headersReturned, true);
});

const privatePath =
  "/api/matters/11111111-1111-4111-8111-111111111111/attachments/22222222-2222-4222-8222-222222222222/download";
function byteResponse(
  values = [new Uint8Array([1, 2, 3])],
  init: ResponseInit = {},
): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const value of values) controller.enqueue(value);
        controller.close();
      },
    }),
    {
      ...init,
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
        ...init.headers,
      },
    },
  );
}
function byteError(code: string) {
  return (error: unknown) =>
    error instanceof MobileApiError &&
    error.code === code &&
    error.outcome === "rejected";
}

test("private bytes use injected GET-only native fetch, owned auth, no cookies/redirect/cache and authoritative automated marker", async () => {
  for (const automated of [false, true]) {
    const controller = new AbortController();
    const source = new Uint8Array([1, 2, 3]);
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      automated,
      { platform: "ios", version: "0.1.0" },
      async (url, init) => {
        assert.equal(url, `https://caseops.ai${privatePath}?inline=true`);
        assert.equal(init.method, "GET");
        assert.equal(init.body, undefined);
        assert.equal(init.credentials, "omit");
        assert.equal(init.redirect, "error");
        assert.equal(init.cache, "no-store");
        assert.equal(init.signal?.aborted, false);
        const headers = new Headers(init.headers);
        assert.equal(headers.get("Authorization"), "Bearer fixture-access");
        assert.equal(headers.has("Cookie"), false);
        assert.equal(headers.get("Cache-Control"), "no-store");
        assert.equal(
          headers.get("X-CaseOps-Automated-Test"),
          automated ? "no-paid-providers" : null,
        );
        assert.equal(headers.has("Range"), false);
        return byteResponse([source]);
      },
    );
    const value = await transport.requestBytes(
      `${privatePath}?inline=true`,
      { signal: controller.signal, maxBytes: 3 },
      "fixture-access",
    );
    assert.deepEqual(value, {
      bytes: new Uint8Array([1, 2, 3]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    });
    assert.deepEqual(source, new Uint8Array(3));
    value.bytes.fill(0);
  }
});

test("private byte allowlist rejects non-UUID, escaped, cross-realm and altered download paths before any fetch", async () => {
  let calls = 0;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => {
      calls++;
      return byteResponse();
    },
  );
  for (const path of [
    "https://caseops.ai" + privatePath,
    "//attacker.test" + privatePath,
    privatePath + "/",
    privatePath + "?inline=false",
    privatePath + "?inline=true&inline=true",
    privatePath + "?inline=true&other=1",
    privatePath + "?inline=%74rue",
    privatePath + "#fragment",
    privatePath + "\n",
    privatePath.replace("/download", "/policy"),
    privatePath.replace("11111111-", "%311111111-"),
    privatePath.replace("/attachments/", "/attachments/../attachments/"),
    "/api/matters/fixture/attachments/fixture/download",
    "/api/portal/matters/fixture/download",
    privatePath.replace("attachments", "files"),
  ]) {
    await assert.rejects(
      transport.requestBytes(path, { maxBytes: 10 }, "fixture-access"),
    );
  }
  assert.equal(calls, 0);
});

test("private byte options reject caller headers/method/URL and invalid caps before transport; cap cannot exceed 50 MiB", async () => {
  let calls = 0;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => {
      calls++;
      return byteResponse([]);
    },
  );
  for (const maxBytes of [0, -1, 0.5, NaN, Infinity, MAX_PRIVATE_BYTES + 1])
    await assert.rejects(
      transport.requestBytes(privatePath, { maxBytes }, "fixture-access"),
    );
  for (const extra of [
    { headers: { Cookie: "private" } },
    { method: "POST" },
    { method: "POST", body: { date: "2026-12-31" } },
    { url: "https://attacker.test" },
    { cache: "force-cache" },
  ]) {
    const options = { maxBytes: 10, ...extra } as unknown as Parameters<
      typeof transport.requestBytes
    >[1];
    await assert.rejects(
      transport.requestBytes(privatePath, options, "fixture-access"),
    );
  }
  assert.equal(calls, 0);
  assert.equal(
    (
      await transport.requestBytes(
        privatePath,
        { maxBytes: MAX_PRIVATE_BYTES },
        "fixture-access",
      )
    ).bytes.length,
    0,
  );
  assert.equal(MAX_PRIVATE_BYTES, 52_428_800);
});

test("private stream counts each chunk before copying, rejects dishonest length/overflow and cancels/zeros abandoned bytes", async () => {
  for (const length of [null, "2"]) {
    let cancelled = 0;
    let signal: AbortSignal | null | undefined;
    const chunks = [new Uint8Array([4, 5]), new Uint8Array([6, 7])];
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async (_url, init) => {
        signal = init.signal;
        const headers = new Headers({ "Content-Type": "application/pdf" });
        if (length !== null) headers.set("Content-Length", length);
        return new Response(
          new ReadableStream({
            start(controller) {
              chunks.forEach((chunk) => controller.enqueue(chunk));
            },
            cancel() {
              cancelled++;
            },
          }),
          { headers },
        );
      },
    );
    await assert.rejects(
      transport.requestBytes(privatePath, { maxBytes: 3 }, "fixture-access"),
      byteError("private_bytes_too_large"),
    );
    assert.equal(cancelled, 1);
    assert.equal(signal?.aborted, true);
    for (const chunk of chunks) assert.deepEqual(chunk, new Uint8Array(2));
  }
});

test("oversized/invalid declared lengths cancel before reading or allocating a private body", async () => {
  for (const length of ["4", "9007199254740992", "-1", "3.0", "garbage"]) {
    let reads = 0,
      cancelled = 0;
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async () =>
        new Response(
          new ReadableStream(
            {
              pull() {
                reads++;
              },
              cancel() {
                cancelled++;
              },
            },
            { highWaterMark: 0 },
          ),
          {
            headers: {
              "Content-Type": "application/pdf",
              "Content-Length": length,
            },
          },
        ),
    );
    await assert.rejects(
      transport.requestBytes(privatePath, { maxBytes: 3 }, "fixture-access"),
    );
    assert.equal(reads, 0);
    assert.equal(cancelled, 1);
  }
  const truncated = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () =>
      byteResponse([new Uint8Array([1])], {
        headers: { "Content-Length": "2" },
      }),
  );
  await assert.rejects(
    truncated.requestBytes(privatePath, { maxBytes: 3 }, "fixture-access"),
    byteError("invalid_byte_response"),
  );
});

test("one-byte range probe requires exact 206, bytes 0-0/positive-total and exactly one streamed byte", async () => {
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (_url, init) => {
      assert.equal(new Headers(init.headers).get("Range"), "bytes=0-0");
      return byteResponse([new Uint8Array([9])], {
        status: 206,
        headers: { "Content-Range": "bytes 0-0/123456", "Content-Length": "1" },
      });
    },
  );
  const result = await transport.requestBytes(
    privatePath,
    { maxBytes: 1, rangeProbe: true },
    "fixture-access",
  );
  assert.equal(result.status, 206);
  assert.equal(result.contentRange, "bytes 0-0/123456");
  assert.deepEqual(result.bytes, new Uint8Array([9]));
  for (const range of [
    null,
    "bytes 0-1/10",
    "bytes 1-1/10",
    "bytes 0-0/*",
    "bytes 0-0/0",
    "bytes 0-0/9007199254740992",
    "items 0-0/10",
  ]) {
    const invalid = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async () =>
        byteResponse([new Uint8Array([1])], {
          status: 206,
          headers: range === null ? {} : { "Content-Range": range },
        }),
    );
    await assert.rejects(
      invalid.requestBytes(
        privatePath,
        { maxBytes: 5, rangeProbe: true },
        "fixture-access",
      ),
      byteError("invalid_byte_range"),
    );
  }
  for (const values of [[], [new Uint8Array([1, 2])]]) {
    const invalid = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async () =>
        byteResponse(values, {
          status: 206,
          headers: { "Content-Range": "bytes 0-0/10" },
        }),
    );
    await assert.rejects(
      invalid.requestBytes(
        privatePath,
        { maxBytes: 5, rangeProbe: true },
        "fixture-access",
      ),
    );
  }
  const ignored = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => byteResponse(),
  );
  await assert.rejects(
    ignored.requestBytes(
      privatePath,
      { maxBytes: 5, rangeProbe: true },
      "fixture-access",
    ),
    byteError("invalid_byte_response"),
  );
});

test("redirect status, redirected flag and changed same-origin source identity all cancel without accepting bytes", async () => {
  for (const redirect of ["status", "flag", "same-origin", "cross-origin"]) {
    let cancelled = 0;
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async (_url, init) => {
        assert.equal(init.redirect, "error");
        const response = new Response(
          new ReadableStream({
            cancel() {
              cancelled++;
            },
          }),
          {
            status: redirect === "status" ? 302 : 200,
            headers: { "Content-Type": "application/pdf" },
          },
        );
        if (redirect === "flag")
          Object.defineProperty(response, "redirected", { value: true });
        if (redirect === "same-origin")
          Object.defineProperty(response, "url", {
            value: "https://caseops.ai/api/different-private-source",
          });
        if (redirect === "cross-origin")
          Object.defineProperty(response, "url", {
            value: "https://attacker.test/private",
          });
        return response;
      },
    );
    await assert.rejects(
      transport.requestBytes(privatePath, { maxBytes: 10 }, "fixture-access"),
      byteError("unsafe_redirect"),
    );
    assert.equal(cancelled, 1);
  }
});

test("HTTP refusals never parse JSON/text/arrayBuffer error bodies or expose their private content", async () => {
  for (const status of [401, 403, 404, 429, 500]) {
    let cancelled = 0,
      consumed = 0;
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async () => {
        const response = new Response(
          new ReadableStream({
            cancel() {
              cancelled++;
            },
          }),
          { status },
        );
        response.json = async () => {
          consumed++;
          throw new Error("Private error body");
        };
        response.text = async () => {
          consumed++;
          throw new Error("Private error body");
        };
        response.arrayBuffer = async () => {
          consumed++;
          throw new Error("Private error body");
        };
        return response;
      },
    );
    await assert.rejects(
      transport.requestBytes(privatePath, { maxBytes: 10 }, "fixture-access"),
      (error) =>
        error instanceof MobileApiError &&
        error.status === status &&
        !error.message.includes("Private error body"),
    );
    assert.equal(consumed, 0);
    assert.equal(cancelled, 1);
  }
});

test("private deadline includes body; cancelling a stalled reader cancels its stream and zeros consumed chunks", async (context) => {
  let cancelled = 0;
  let reachedStalledRead!: () => void;
  const stalledRead = new Promise<void>((resolve) => {
    reachedStalledRead = resolve;
  });
  const chunk = new Uint8Array([1, 2]);
  // No prefetch: pull occurs only when the transport requests its second
  // read, after it has copied and zeroed the first consumed chunk.
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(chunk);
      },
      pull() {
        reachedStalledRead();
      },
      cancel() {
        cancelled++;
      },
    }, { highWaterMark: 0 }),
    { headers: { "Content-Type": "application/pdf" } },
  );
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => response,
    10,
  );
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1700000000000 });
  try {
    const request = transport.requestBytes(privatePath, { maxBytes: 10 }, "fixture-access");
    const rejection = assert.rejects(request, byteError("request_aborted"));
    await stalledRead;
    assert.deepEqual(chunk, new Uint8Array(2), "the transport actually consumed its first chunk");
    context.mock.timers.tick(9);
    await Promise.resolve();
    assert.equal(cancelled, 0, "the original ten-millisecond deadline has not elapsed");
    context.mock.timers.tick(1);
    await rejection;
    assert.equal(cancelled, 1);
    assert.deepEqual(chunk, new Uint8Array(2));
  } finally {
    context.mock.timers.reset();
  }
});

test("caller abort is bounded even for a fetcher ignoring its signal; late response is cancelled", async () => {
  let release!: (response: Response) => void;
  let cancelled = 0;
  const abort = new AbortController();
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  const rejection = assert.rejects(
    transport.requestBytes(
      privatePath,
      { maxBytes: 10, signal: abort.signal },
      "fixture-access",
    ),
    byteError("request_aborted"),
  );
  abort.abort();
  await rejection;
  release(
    new Response(
      new ReadableStream({
        cancel() {
          cancelled++;
        },
      }),
    ),
  );
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(cancelled, 1);
});

test("private pre-aborted requests never fetch and successful metadata remains literal rather than fabricated", async () => {
  const abort = new AbortController();
  abort.abort();
  let calls = 0;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => {
      calls++;
      return new Response(new Uint8Array([1]), {
        headers: { "Content-Type": "application/pdf" },
      });
    },
  );
  await assert.rejects(
    transport.requestBytes(
      privatePath,
      { maxBytes: 1, signal: abort.signal },
      "fixture-access",
    ),
    byteError("request_aborted"),
  );
  assert.equal(calls, 0);
  const result = await transport.requestBytes(
    privatePath,
    { maxBytes: 1 },
    "fixture-access",
  );
  assert.equal(result.cacheControl, null);
  assert.equal(result.contentRange, null);
});

test("private cap and range mode are snapshotted before asynchronous fetch returns", async () => {
  let release!: (response: Response) => void;
  const options = { maxBytes: 1, rangeProbe: false };
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  const rejection = assert.rejects(
    transport.requestBytes(privatePath, options, "fixture-access"),
    byteError("private_bytes_too_large"),
  );
  options.maxBytes = MAX_PRIVATE_BYTES;
  options.rangeProbe = true;
  release(byteResponse([new Uint8Array([1, 2])]));
  await rejection;
});

test("tiny/empty stream chunks do not create an unbounded retained chunk inventory or corrupt output", async () => {
  let offset = 0;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (offset === 10_000) {
              controller.close();
              return;
            }
            controller.enqueue(new Uint8Array(0));
            controller.enqueue(new Uint8Array([offset++ % 251]));
          },
        }),
        { headers: { "Content-Type": "application/pdf" } },
      ),
  );
  const result = await transport.requestBytes(
    privatePath,
    { maxBytes: 10_000 },
    "fixture-access",
  );
  assert.equal(result.bytes.length, 10_000);
  for (let i = 0; i < result.bytes.length; i++)
    assert.equal(result.bytes[i], i % 251);
});

test("missing body/type and unexpected partial responses fail closed without falling back to unbounded consumers", async () => {
  for (const response of [
    new Response(null),
    new Response(new Uint8Array([1])),
    byteResponse([new Uint8Array([1])], { status: 206 }),
    byteResponse([new Uint8Array([1])], {
      headers: { "Content-Range": "bytes 0-0/10" },
    }),
  ]) {
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async () => response,
    );
    await assert.rejects(
      transport.requestBytes(privatePath, { maxBytes: 10 }, "fixture-access"),
    );
  }
});

test("platform-hyphenated paths are rejected before transport and RFC 7807 bare type slugs provide fallback error codes", async () => {
  for (const blocked of [
    "/api/platform-admin/users",
    "/api/platform-console/overview",
    "/api/platform/status",
    "/api/portal/matters",
  ]) {
    assert.throws(() => checkedApiPath(blocked));
  }
  const slugTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "0.1.0" },
    async () =>
      Response.json(
        {
          type: "session_limit_reached",
          detail: "Too many active device sessions.",
        },
        { status: 409 },
      ),
  );
  await assert.rejects(
    slugTransport.request("/api/matters/"),
    (error: unknown) =>
      error instanceof MobileApiError &&
      error.status === 409 &&
      error.code === "session_limit_reached" &&
      error.message === "Too many active device sessions.",
  );
  const genericUriTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "0.1.0" },
    async () =>
      Response.json(
        {
          type: "https://httpstatuses.com/409",
          detail: "Conflict.",
        },
        { status: 409 },
      ),
  );
  await assert.rejects(
    genericUriTransport.request("/api/matters/"),
    (error: unknown) =>
      error instanceof MobileApiError &&
      error.status === 409 &&
      error.code === "request_rejected",
  );
});

test("requestDocxPreview enforces exact preview path, 1 MiB pre-parse byte cap, JSON content-type, and cache-control preservation", async () => {
  const previewPath =
    "/api/matters/11111111-1111-1111-1111-111111111111/attachments/22222222-2222-2222-2222-222222222222/preview";
  assert.throws(() =>
    checkedDocxPreviewRequest("/api/matters/", { maxBytes: 1024 }),
  );
  assert.throws(() =>
    checkedDocxPreviewRequest(previewPath, {
      maxBytes: MAX_DOCX_PREVIEW_BYTES + 1,
    }),
  );

  const payload = {
    attachment_id: "22222222-2222-2222-2222-222222222222",
    filename: "MSA.docx",
    content_type:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    paragraphs: ["Clause 1. Definitions."],
    table_rows: [["Party", "Role"]],
  };
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const okTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (url, init) => {
      assert.equal(url, `https://caseops.ai${previewPath}`);
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      return new Response(
        new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(encoded.slice());
            ctrl.close();
          },
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
            "Content-Length": String(encoded.byteLength),
          },
        },
      );
    },
  );
  const res = await okTransport.requestDocxPreview(
    previewPath,
    { maxBytes: 4096 },
    "tok-access",
  );
  assert.equal(res.cacheControl, "private, no-store, max-age=0");
  assert.deepEqual(res.value, payload);

  // Oversize stream fails closed before JSON.parse
  const oversizeTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () =>
      new Response(
        new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(new Uint8Array(128));
            ctrl.close();
          },
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "private, no-store",
          },
        },
      ),
  );
  await assert.rejects(
    oversizeTransport.requestDocxPreview(
      previewPath,
      { maxBytes: 64 },
      "tok-access",
    ),
    (err: unknown) =>
      err instanceof MobileApiError && err.code === "private_bytes_too_large",
  );
});

test("checkedBytesRequest and JsonTransport allow billing invoice/receipt PDFs on Android only and refuse iOS", async () => {
  const invoicePdfPath =
    "/api/billing/invoices/33333333-3333-4333-8333-333333333333/download";
  const receiptPdfPath =
    "/api/billing/invoices/33333333-3333-4333-8333-333333333333/receipt";

  // Direct checkedBytesRequest enforcement
  assert.doesNotThrow(() =>
    checkedBytesRequest(invoicePdfPath, { maxBytes: 1024 }, "android"),
  );
  assert.doesNotThrow(() =>
    checkedBytesRequest(receiptPdfPath, { maxBytes: 1024 }, "android"),
  );
  for (const deniedPlatform of ["ios", "iOS", "web", "", undefined, null]) {
    assert.throws(
      () =>
        checkedBytesRequest(
          invoicePdfPath,
          { maxBytes: 1024 },
          deniedPlatform,
        ),
      /only allowed on Android/i,
    );
    assert.throws(
      () =>
        checkedBytesRequest(
          receiptPdfPath,
          { maxBytes: 1024 },
          deniedPlatform,
        ),
      /only allowed on Android/i,
    );
  }
  for (const badBillingPath of [
    `${invoicePdfPath}?format=json`,
    `${invoicePdfPath}?inline=true`,
    `${receiptPdfPath}/`,
    "/api/billing/invoices/not-a-uuid/download",
    "/api/billing/invoices/33333333-3333-4333-8333-333333333333/pay-link",
    "/api/billing/statement?format=pdf",
  ]) {
    assert.throws(() =>
      checkedBytesRequest(badBillingPath, { maxBytes: 1024 }, "android"),
    );
  }

  // iOS JsonTransport refuses billing PDFs before issuing any network request
  let iosCalls = 0;
  const iosTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "1.0.0" },
    async () => {
      iosCalls++;
      return byteResponse();
    },
  );
  assert.equal(iosTransport.clientPlatform, "ios");
  await assert.rejects(
    iosTransport.requestBytes(invoicePdfPath, { maxBytes: 1024 }, "tok-ios"),
    /only allowed on Android/i,
  );
  await assert.rejects(
    iosTransport.requestBytes(receiptPdfPath, { maxBytes: 1024 }, "tok-ios"),
    /only allowed on Android/i,
  );
  assert.equal(iosCalls, 0);

  // Android JsonTransport fetches both invoice PDF and receipt PDF with verified platform header
  const seenUrls: string[] = [];
  const pdfMagic = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
  const androidTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "1.0.0" },
    async (url, init) => {
      seenUrls.push(url);
      assert.equal(
        new Headers(init.headers).get("X-CaseOps-Client-Platform"),
        "android",
      );
      return byteResponse([new Uint8Array(pdfMagic)]);
    },
  );
  assert.equal(androidTransport.clientPlatform, "android");
  const invRes = await androidTransport.requestBytes(
    invoicePdfPath,
    { maxBytes: 1024 },
    "tok-android",
  );
  assert.deepEqual(invRes.bytes, pdfMagic);
  assert.equal(invRes.contentType, "application/pdf");

  const rcpRes = await androidTransport.requestBytes(
    receiptPdfPath,
    { maxBytes: 1024 },
    "tok-android",
  );
  assert.deepEqual(rcpRes.bytes, pdfMagic);
  assert.deepEqual(seenUrls, [
    `https://caseops.ai${invoicePdfPath}`,
    `https://caseops.ai${receiptPdfPath}`,
  ]);
});

test("checkedBytesRequest and JsonTransport allow rendition, matter invoice, case-tracking source, notice, and contract downloads on both iOS and Android", async () => {
  const u1 = "11111111-1111-4111-8111-111111111111";
  const u2 = "22222222-2222-4222-8222-222222222222";
  const u3 = "33333333-3333-4333-8333-333333333333";
  const allowedPaths = [
    `/api/matters/${u1}/attachments/${u2}/renditions/${u3}/download`,
    `/api/matters/${u1}/invoices/${u2}/download`,
    `/api/case-tracking/bookmarks/${u1}/updates/${u2}/source`,
    `/api/case-tracking/bookmarks/${u1}/updates/${u2}/source?inline=true`,
    `/api/notices/${u1}/download`,
    `/api/contracts/${u1}/attachments/${u2}/download`,
    `/api/contracts/${u1}/attachments/${u2}/preview`,
  ];

  for (const platform of ["ios", "android"] as const) {
    for (const path of allowedPaths) {
      assert.doesNotThrow(
        () => checkedBytesRequest(path, { maxBytes: 1024 }, platform),
        `${platform} should allow ${path}`,
      );
    }

    const fetched: string[] = [];
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform, version: "1.0.0" },
      async (url) => {
        fetched.push(url);
        return byteResponse([new Uint8Array([0x25, 0x50, 0x44, 0x46])]);
      },
    );
    for (const path of allowedPaths) {
      const res = await transport.requestBytes(
        path,
        { maxBytes: 1024 },
        `tok-${platform}`,
      );
      assert.equal(res.status, 200);
      assert.equal(res.bytes.length, 4);
    }
    assert.deepEqual(
      fetched,
      allowedPaths.map((p) => `https://caseops.ai${p}`),
    );
  }

  for (const rejected of [
    `/api/matters/${u1}/attachments/${u2}/renditions/${u3}/download?inline=true`,
    `/api/matters/not-a-uuid/attachments/${u2}/renditions/${u3}/download`,
    `/api/matters/${u1}/invoices/${u2}/download?inline=true`,
    `/api/matters/${u1}/invoices/not-a-uuid/download`,
    `/api/case-tracking/bookmarks/${u1}/updates/${u2}/source?inline=false`,
    `/api/case-tracking/bookmarks/${u1}/updates/${u2}/source?inline=true&other=1`,
    `/api/notices/${u1}/download?inline=true`,
    `/api/notices/not-a-uuid/download`,
    `/api/contracts/${u1}/attachments/${u2}/redline`,
    `/api/contracts/${u1}/attachments/${u2}/download?inline=true`,
    `/api/contracts/${u1}/attachments/${u2}/preview?inline=true`,
    `/api/contracts/not-a-uuid/attachments/${u2}/download`,
  ]) {
    for (const platform of ["ios", "android"] as const) {
      assert.throws(
        () => checkedBytesRequest(rejected, { maxBytes: 1024 }, platform),
        `${platform} must reject ${rejected}`,
      );
    }
  }
});

test("MOB-021: checkedBytesRequest and JsonTransport allow bounded POST /api/cause-lists/download and reject GET/oversized/extra options", async () => {
  const path = "/api/cause-lists/download";
  for (const platform of ["ios", "android"] as const) {
    assert.doesNotThrow(() =>
      checkedBytesRequest(
        path,
        {
          method: "POST",
          body: { date: "2026-12-31", court: null, source: "both", sort: "hearing_date" },
          maxBytes: 1024,
        },
        platform,
      ),
    );
    // GET or missing body must be rejected
    assert.throws(() => checkedBytesRequest(path, { maxBytes: 1024 }, platform));
    // rangeProbe must be rejected on POST cause-list export
    assert.throws(() =>
      checkedBytesRequest(
        path,
        { method: "POST", body: { date: "2026-12-31" }, rangeProbe: true, maxBytes: 1024 },
        platform,
      ),
    );
    // Oversized JSON payload (> 4 KiB) must be rejected
    assert.throws(() =>
      checkedBytesRequest(
        path,
        { method: "POST", body: { note: "x".repeat(5000) }, maxBytes: 1024 },
        platform,
      ),
    );
    // Query-string variation must be rejected
    assert.throws(() =>
      checkedBytesRequest(
        `${path}?format=pdf`,
        { method: "POST", body: { date: "2026-12-31" }, maxBytes: 1024 },
        platform,
      ),
    );
  }

  let capturedInit: RequestInit | undefined;
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "1.9.0" },
    async (url, init) => {
      assert.equal(url, "https://caseops.ai/api/cause-lists/download");
      capturedInit = init;
      return byteResponse([new Uint8Array([0x25, 0x50, 0x44, 0x46])]);
    },
  );
  const res = await transport.requestBytes(
    path,
    {
      method: "POST",
      body: { date: "2026-12-31", court: "Delhi High Court", source: "both", sort: "hearing_date" },
      maxBytes: 4096,
    },
    "tok-pdf",
  );
  assert.equal(res.bytes.length, 4);
  assert.equal(capturedInit?.method, "POST");
  assert.equal(capturedInit?.credentials, "omit");
  assert.equal(capturedInit?.redirect, "error");
  assert.equal(
    new Headers(capturedInit?.headers).get("Content-Type"),
    "application/json",
  );
  assert.equal(
    new Headers(capturedInit?.headers).get("Authorization"),
    "Bearer tok-pdf",
  );
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    date: "2026-12-31",
    court: "Delhi High Court",
    source: "both",
    sort: "hearing_date",
  });
});

test("requestBytes uses 120s deadline for full downloads on default timeout and keeps 20s for range probes", async (context) => {
  context.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: 1_700_000_000_000,
  });
  try {
    // 1. Full byte download (default timeoutMs = 20_000) stays open past 20s and times out at 120s
    let fullAborted = false;
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => {
              fullAborted = true;
              reject(new Error("aborted"));
            },
            { once: true },
          );
        }),
    );
    const fullReq = assert.rejects(
      transport.requestBytes(privatePath, { maxBytes: 1024 }, "tok"),
      byteError("request_aborted"),
    );
    context.mock.timers.tick(20_000);
    await Promise.resolve();
    assert.equal(fullAborted, false, "Full download must not abort at 20s");
    context.mock.timers.tick(99_999);
    await Promise.resolve();
    assert.equal(fullAborted, false, "Full download must not abort before 120s");
    context.mock.timers.tick(1);
    await fullReq;
    assert.equal(fullAborted, true);

    // 2. rangeProbe: true keeps the 20s deadline
    let probeAborted = false;
    const probeTransport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "0.1.0" },
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => {
              probeAborted = true;
              reject(new Error("aborted"));
            },
            { once: true },
          );
        }),
    );
    const probeReq = assert.rejects(
      probeTransport.requestBytes(
        privatePath,
        { maxBytes: 1, rangeProbe: true },
        "tok",
      ),
      byteError("request_aborted"),
    );
    context.mock.timers.tick(19_999);
    await Promise.resolve();
    assert.equal(probeAborted, false);
    context.mock.timers.tick(1);
    await probeReq;
    assert.equal(probeAborted, true);
  } finally {
    context.mock.timers.reset();
  }
});

test("requestBytes and requestDocxPreview inspect bounded 403/426 JSON problems without exposing ordinary 403 text or unbounded bodies", async () => {
  const previewPath =
    "/api/matters/11111111-1111-4111-8111-111111111111/attachments/22222222-2222-4222-8222-222222222222/preview";

  const makeStreamJson = (
    payload: string,
    status: number,
    headers: Record<string, string> = {},
  ) => {
    const bytes = new TextEncoder().encode(payload);
    return new Response(
      new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(bytes);
          ctrl.close();
        },
      }),
      {
        status,
        headers: {
          "Content-Type": "application/problem+json; charset=utf-8",
          ...headers,
        },
      },
    );
  };

  for (const mode of ["bytes", "preview"] as const) {
    const call = (transport: JsonTransport) =>
      mode === "bytes"
        ? transport.requestBytes(privatePath, { maxBytes: 1024 }, "tok")
        : transport.requestDocxPreview(previewPath, { maxBytes: 4096 }, "tok");
    const fallbackCode =
      mode === "bytes" ? "private_bytes_rejected" : "private_preview_rejected";

    // 1. 403 native_mfa_required preserves exact code
    const mfaTransport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "1.0.0" },
      async () =>
        makeStreamJson(
          JSON.stringify({
            type: "native_mfa_required",
            detail: "Native MFA session expired.",
          }),
          403,
        ),
    );
    await assert.rejects(
      call(mfaTransport),
      (err: unknown) =>
        err instanceof MobileApiError &&
        err.status === 403 &&
        err.code === "native_mfa_required" &&
        err.message === "Native MFA session expired.",
    );

    // 2. 403 MFA step-up preserves detail message and step-up code
    const stepUpTransport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "1.0.0" },
      async () =>
        makeStreamJson(
          JSON.stringify({
            detail: "Complete MFA step-up to continue. Purpose: attachment_download.",
          }),
          403,
        ),
    );
    await assert.rejects(
      call(stepUpTransport),
      (err: unknown) =>
        err instanceof MobileApiError &&
        err.status === 403 &&
        err.code === "mfa_step_up_required" &&
        err.message.includes("Purpose: attachment_download"),
    );

    // 3. Ordinary 403 JSON does not leak server detail and preserves existing fallback
    const ordinary403 = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "1.0.0" },
      async () =>
        makeStreamJson(
          JSON.stringify({ detail: "Sensitive internal ACL rule #42" }),
          403,
        ),
    );
    await assert.rejects(
      call(ordinary403),
      (err: unknown) =>
        err instanceof MobileApiError &&
        err.status === 403 &&
        err.code === fallbackCode &&
        err.message === "You no longer have access to this file.",
    );

    // 4. Oversize (> 4096 bytes) 403 JSON is ignored safely
    const huge403 = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "1.0.0" },
      async () =>
        makeStreamJson(
          JSON.stringify({
            code: "native_mfa_required",
            detail: "x".repeat(5000),
          }),
          403,
        ),
    );
    await assert.rejects(
      call(huge403),
      (err: unknown) =>
        err instanceof MobileApiError &&
        err.status === 403 &&
        err.code === fallbackCode,
    );

    // 5. 426 JSON passes parsed problem body to admission.incompatible(body)
    const incompatibleCalls: unknown[] = [];
    const body426 = {
      code: "native_client_update_required",
      status: 426,
      platform: "ios",
      minimum_supported_version: "2.0.0",
    };
    const compat426 = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform: "ios", version: "1.0.0" },
      async () => makeStreamJson(JSON.stringify(body426), 426),
      20_000,
      {
        admit: () => {},
        incompatible: (b) => incompatibleCalls.push(b),
      },
    );
    await assert.rejects(
      call(compat426),
      (err: unknown) => err instanceof MobileApiError && err.status === 426,
    );
    assert.deepEqual(incompatibleCalls, [body426]);
  }
});

test("JsonTransport.request calls admission.incompatible once with parsed 426 body and only passes null if JSON parsing fails", async () => {
  const parsedCalls: unknown[] = [];
  const body426 = {
    code: "native_client_update_required",
    status: 426,
    platform: "android",
    minimum_supported_version: "3.0.0",
  };
  const valid426 = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "1.0.0" },
    async () => Response.json(body426, { status: 426 }),
    20_000,
    {
      admit: () => {},
      incompatible: (b) => parsedCalls.push(b),
    },
  );
  await assert.rejects(
    valid426.request("/api/matters/"),
    (err: unknown) =>
      err instanceof MobileApiError &&
      err.status === 426 &&
      err.code === "native_client_update_required",
  );
  assert.deepEqual(parsedCalls, [body426]);

  const invalidCalls: unknown[] = [];
  const malformed426 = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "1.0.0" },
    async () => new Response("not-json", { status: 426 }),
    20_000,
    {
      admit: () => {},
      incompatible: (b) => invalidCalls.push(b),
    },
  );
  await assert.rejects(
    malformed426.request("/api/matters/"),
    (err: unknown) =>
      err instanceof MobileApiError &&
      err.status === 426 &&
      err.code === "invalid_response",
  );
  assert.deepEqual(invalidCalls, [null]);
});


