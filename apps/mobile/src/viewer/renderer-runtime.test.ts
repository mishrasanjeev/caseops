import assert from "node:assert/strict";
import { test } from "node:test";
import { rendererMain } from "./renderer-runtime.ts";

type Listener = (event: any) => void;

function createDomEnv(options: {
  pdfFactory?: (params: any) => any;
  imageSize?: { width: number; height: number; fail?: boolean };
  innerWidth?: number;
  devicePixelRatio?: number;
} = {}) {
  const sent: Array<Record<string, unknown>> = [];
  const windowListeners = new Map<string, Listener[]>();
  const docListeners = new Map<string, Listener[]>();
  const revokedUrls: string[] = [];
  const drawImageCalls: unknown[][] = [];

  const elements: Record<string, any> = {
    content: { hidden: true },
    status: { textContent: "" },
    "page-text": { textContent: "" },
    page: {
      width: 0,
      height: 0,
      style: { width: "", height: "" },
      attrs: {} as Record<string, string>,
      setAttribute(name: string, value: string) {
        this.attrs[name] = value;
      },
      getContext() {
        return {
          drawImage(...args: unknown[]) {
            drawImageCalls.push(args);
          },
        };
      },
    },
  };

  let lastDocumentParams: any = null;
  let lastDocumentTask: any = null;

  const mockWindow: any = {
    location: { origin: "null" },
    innerWidth: options.innerWidth ?? 420,
    devicePixelRatio: options.devicePixelRatio ?? 1,
    ReactNativeWebView: {
      postMessage(raw: string) {
        sent.push(JSON.parse(raw));
      },
    },
    pdfjsLib: {
      AnnotationMode: { DISABLE: 0 },
      getDocument(params: any) {
        lastDocumentParams = params;
        const t = options.pdfFactory
          ? options.pdfFactory(params)
          : {
              promise: Promise.resolve({
                numPages: 2,
                isPureXfa: false,
                async getPage(pageNum: number) {
                  return {
                    getViewport({ scale }: { scale: number }) {
                      return { width: 200 * scale, height: 300 * scale };
                    },
                    render() {
                      return {
                        promise: Promise.resolve(),
                        cancel() {},
                      };
                    },
                    streamTextContent() {
                      let step = 0;
                      return {
                        getReader() {
                          return {
                            async read() {
                              if (step++ === 0) {
                                return {
                                  done: false,
                                  value: {
                                    items: [
                                      { str: `Page ${pageNum} body`, hasEOL: true },
                                      { str: 123 },
                                    ],
                                  },
                                };
                              }
                              return { done: true, value: undefined };
                            },
                            async cancel() {},
                            releaseLock() {},
                          };
                        },
                      };
                    },
                    cleanup() {},
                  };
                },
              }),
              async destroy() {},
              onPassword: null as null | (() => void),
            };
        lastDocumentTask = t;
        return t;
      },
    },
    addEventListener(type: string, fn: Listener) {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
  };

  const mockDocument: any = {
    hidden: false,
    getElementById(id: string) {
      return elements[id] ?? null;
    },
    addEventListener(type: string, fn: Listener) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };

  class MockImage {
    naturalWidth = options.imageSize?.width ?? 100;
    naturalHeight = options.imageSize?.height ?? 80;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private _src = "";
    get src() {
      return this._src;
    }
    set src(value: string) {
      this._src = value;
      if (!value) return;
      queueMicrotask(() => {
        if (options.imageSize?.fail) this.onerror?.();
        else this.onload?.();
      });
    }
  }

  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevImage = (globalThis as any).Image;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;

  (globalThis as any).window = mockWindow;
  (globalThis as any).document = mockDocument;
  (globalThis as any).Image = MockImage;
  URL.createObjectURL = () => "blob:mock-object-url";
  URL.revokeObjectURL = (url: string) => {
    revokedUrls.push(url);
  };

  const dispatchWindow = (type: string, event: any) => {
    for (const fn of windowListeners.get(type) ?? []) fn(event);
  };
  const dispatchDoc = (type: string, event: any) => {
    for (const fn of docListeners.get(type) ?? []) fn(event);
  };
  const sendMessage = (payload: unknown, overrides: Record<string, unknown> = {}) => {
    const ev = {
      origin: "",
      source: null,
      data: typeof payload === "string" ? payload : JSON.stringify(payload),
      ...overrides,
    };
    dispatchWindow("message", ev);
    return ev;
  };

  const cleanup = () => {
    sendMessage({ id: "doc-1", type: "purge" });
    (globalThis as any).window = prevWindow;
    (globalThis as any).document = prevDocument;
    (globalThis as any).Image = prevImage;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  };

  return {
    sent,
    elements,
    mockWindow,
    mockDocument,
    revokedUrls,
    drawImageCalls,
    getLastDocumentParams: () => lastDocumentParams,
    getLastDocumentTask: () => lastDocumentTask,
    dispatchWindow,
    dispatchDoc,
    sendMessage,
    cleanup,
  };
}

const DEFAULT_CONFIG = {
  id: "doc-1",
  limits: {
    maxBytes: 1024,
    maxPages: 5,
    maxCanvasPixels: 4_000_000,
    maxImagePixels: 1_000_000,
    maxPageTextCharacters: 200,
    chunkBytes: 128,
    renderMs: 5_000,
    leaseMs: 300_000,
  },
  assets: {
    "cmaps/test.bcmap": Buffer.from("CMAP").toString("base64"),
    "standard_fonts/font.pfb": Buffer.from("FONT").toString("base64"),
  },
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

test("rendererMain streams and renders PDFs, navigates, handles resize, fetches bundled assets, and blocks network APIs", async () => {
  const env = createDomEnv();
  try {
    rendererMain(DEFAULT_CONFIG);
    assert.deepEqual(env.sent[0], { id: "doc-1", type: "ready" });

    // Network and browser interaction guards
    await assert.rejects(() => env.mockWindow.fetch(), /Network disabled/);
    for (const ctor of ["XMLHttpRequest", "WebSocket", "EventSource", "Worker", "SharedWorker"]) {
      assert.throws(() => new env.mockWindow[ctor](), /Network and workers disabled/);
    }
    assert.equal(env.mockWindow.open(), null);
    env.mockWindow.print();

    let prevented = false;
    env.dispatchDoc("contextmenu", { preventDefault() { prevented = true; } });
    assert.equal(prevented, true);

    // Foreign origin and duplicate events are ignored
    env.sendMessage({ id: "doc-1", type: "purge" }, { origin: "https://evil.example", source: {} });
    const ignoredIdEv = env.sendMessage({ id: "other", type: "purge" });
    env.dispatchWindow("message", ignoredIdEv); // seenEvents dedupe
    env.sendMessage({ id: "doc-1", type: "navigate", page: 1, zoom: 1 }); // before load: ignored

    // Stream PDF bytes via begin -> chunk (including duplicate seq ignore) -> end
    const pdfBytes = Buffer.from("%PDF-1.4 sample");
    env.sendMessage({
      id: "doc-1",
      type: "begin",
      kind: "pdf",
      mime: "application/pdf",
      length: pdfBytes.length,
      ttl: 5000,
      page: 1,
      zoom: 1.25,
    });
    assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "ack", sequence: -1 });

    env.sendMessage({
      id: "doc-1",
      type: "chunk",
      sequence: 0,
      data: pdfBytes.toString("base64"),
    });
    assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "ack", sequence: 0 });
    // Duplicate previous chunk is ignored
    const sentBeforeDup = env.sent.length;
    env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: pdfBytes.toString("base64") });
    assert.equal(env.sent.length, sentBeforeDup);

    env.sendMessage({ id: "doc-1", type: "end" });
    await flush();

    assert.equal(env.elements.content.hidden, false);
    assert.equal(env.elements["page-text"].textContent, "Page 1 body\n");
    assert.equal(env.elements.page.attrs["aria-label"], "Page 1 of 2");
    assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "page", page: 1, pages: 2, zoom: 1.25 });

    // BundledBinaryDataFactory tests (valid cMap, valid font, invalid filename, unsupported asset)
    const Factory = env.getLastDocumentParams().BinaryDataFactory;
    const factory = new Factory();
    const cmap = await factory.fetch({ kind: "cMapUrl", filename: "test.bcmap" });
    assert.equal(Buffer.from(cmap).toString("utf8"), "CMAP");
    const font = await factory.fetch({ kind: "standardFontDataUrl", filename: "font.pfb" });
    assert.equal(Buffer.from(font).toString("utf8"), "FONT");
    await assert.rejects(() => factory.fetch({ kind: "cMapUrl", filename: "../secret" }), /Invalid public asset/);
    await assert.rejects(() => factory.fetch({ kind: "other", filename: "test.bcmap" }), /Unsupported document resource/);

    // Navigate to page 2 at zoom 1.5
    env.sendMessage({ id: "doc-1", type: "navigate", page: 2, zoom: 1.5 }, { origin: "null", source: env.mockWindow });
    await flush();
    assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "page", page: 2, pages: 2, zoom: 1.5 });
    assert.equal(env.elements["page-text"].textContent, "Page 2 body\n");

    // Resize triggers debounced re-render
    const pagesBeforeResize = env.sent.filter((m) => m.type === "page").length;
    env.dispatchWindow("resize", {});
    await new Promise((resolve) => setTimeout(resolve, 210));
    assert.ok(env.sent.filter((m) => m.type === "page").length > pagesBeforeResize);

    // Visibility hidden clears live renderer and notifies host with expired once
    env.mockDocument.hidden = true;
    env.dispatchDoc("visibilitychange", {});
    assert.equal(env.elements.status.textContent, "Private document cleared");
    assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "expired" });
    const expiredCount = env.sent.filter((m) => m.type === "expired").length;
    env.dispatchDoc("visibilitychange", {});
    assert.equal(
      env.sent.filter((m) => m.type === "expired").length,
      expiredCount,
    );
  } finally {
    env.cleanup();
  }
});

test("rendererMain renders images, revokes object URLs on purge, and rejects oversized or invalid images", async () => {
  // Valid image
  const env = createDomEnv({ imageSize: { width: 200, height: 150 } });
  try {
    rendererMain(DEFAULT_CONFIG);
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    env.sendMessage({ id: "doc-1", type: "begin", kind: "image", mime: "image/png", length: bytes.length, ttl: 5000, page: 0, zoom: 99 });
    env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: bytes.toString("base64") });
    env.sendMessage({ id: "doc-1", type: "end" });
    await flush();

    assert.equal(env.drawImageCalls.length, 1);
    assert.match(env.elements["page-text"].textContent, /Image document/);
    assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "page", page: 1, pages: 1, zoom: 1 });

    env.sendMessage({ id: "doc-1", type: "purge" });
    assert.deepEqual(env.revokedUrls, ["blob:mock-object-url"]);
  } finally {
    env.cleanup();
  }

  // Oversized image exceeds maxImagePixels -> error
  const oversized = createDomEnv({ imageSize: { width: 2000, height: 2000 } });
  try {
    rendererMain(DEFAULT_CONFIG);
    const bytes = Buffer.from([1, 2, 3]);
    oversized.sendMessage({ id: "doc-1", type: "begin", kind: "image", mime: "image/jpeg", length: bytes.length, ttl: 5000 });
    oversized.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: bytes.toString("base64") });
    oversized.sendMessage({ id: "doc-1", type: "end" });
    await flush();
    assert.deepEqual(oversized.sent.at(-1), { id: "doc-1", type: "error" });
  } finally {
    oversized.cleanup();
  }

  // Corrupt image -> onerror -> error
  const corrupt = createDomEnv({ imageSize: { width: 100, height: 100, fail: true } });
  try {
    rendererMain(DEFAULT_CONFIG);
    const bytes = Buffer.from([1, 2, 3]);
    corrupt.sendMessage({ id: "doc-1", type: "begin", kind: "image", mime: "image/png", length: bytes.length, ttl: 5000 });
    corrupt.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: bytes.toString("base64") });
    corrupt.sendMessage({ id: "doc-1", type: "end" });
    await flush();
    assert.deepEqual(corrupt.sent.at(-1), { id: "doc-1", type: "error" });
  } finally {
    corrupt.cleanup();
  }
});

test("rendererMain rejects protocol violations, password/XFA PDFs, oversized text/pixels, concurrent re-render, and TTL expiry", async () => {
  const cases: Array<{ name: string; run: (env: ReturnType<typeof createDomEnv>) => Promise<void> | void; envOpts?: Parameters<typeof createDomEnv>[0] }> = [
    {
      name: "invalid message payload type",
      run(env) {
        env.dispatchWindow("message", { origin: "", source: null, data: 12345 });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "invalid begin admission",
      run(env) {
        env.sendMessage({ id: "doc-1", type: "begin", kind: "svg", mime: "image/svg+xml", length: 10, ttl: 1000 });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "invalid chunk sequence",
      run(env) {
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: 5, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 2, data: Buffer.from("abc").toString("base64") });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "oversized chunk transfer",
      run(env) {
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: 2, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: Buffer.from("12345").toString("base64") });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "incomplete end transfer",
      run(env) {
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: 10, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "end" });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "unknown command",
      run(env) {
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: 5, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "bogus" });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "invalid navigate position",
      async run(env) {
        const b = Buffer.from("%PDF-1.4");
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: b.length, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: b.toString("base64") });
        env.sendMessage({ id: "doc-1", type: "end" });
        await flush();
        env.sendMessage({ id: "doc-1", type: "navigate", page: 99, zoom: 1 });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "XFA PDF rejected and onPassword triggers fail",
      envOpts: {
        pdfFactory() {
          return {
            promise: Promise.resolve({ numPages: 1, isPureXfa: true }),
            async destroy() {},
            onPassword: null as null | (() => void),
          };
        },
      },
      async run(env) {
        const b = Buffer.from("%PDF");
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: b.length, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: b.toString("base64") });
        env.sendMessage({ id: "doc-1", type: "end" });
        await flush();
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
        env.getLastDocumentTask().onPassword?.();
      },
    },
    {
      name: "invalid page dimensions rejected",
      envOpts: {
        pdfFactory() {
          return {
            promise: Promise.resolve({
              numPages: 1,
              isPureXfa: false,
              async getPage() {
                return { getViewport: () => ({ width: 0, height: 0 }) };
              },
            }),
            async destroy() {},
          };
        },
      },
      async run(env) {
        const b = Buffer.from("%PDF");
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: b.length, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: b.toString("base64") });
        env.sendMessage({ id: "doc-1", type: "end" });
        await flush();
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "page text exceeding character budget rejected",
      envOpts: {
        pdfFactory() {
          return {
            promise: Promise.resolve({
              numPages: 1,
              isPureXfa: false,
              async getPage() {
                return {
                  getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 100 * scale }),
                  render: () => ({ promise: Promise.resolve(), cancel() {} }),
                  streamTextContent: () => ({
                    getReader: () => ({
                      async read() {
                        return { done: false, value: { items: [{ str: "x".repeat(250), hasEOL: false }] } };
                      },
                      async cancel() {},
                      releaseLock() {},
                    }),
                  }),
                  cleanup() {},
                };
              },
            }),
            async destroy() {},
          };
        },
      },
      async run(env) {
        const b = Buffer.from("%PDF");
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: b.length, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: b.toString("base64") });
        env.sendMessage({ id: "doc-1", type: "end" });
        await flush();
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
      },
    },
    {
      name: "empty embedded text shows fallback and concurrent navigate cancels in-flight render",
      envOpts: {
        pdfFactory() {
          let renderCount = 0;
          return {
            promise: Promise.resolve({
              numPages: 2,
              isPureXfa: false,
              async getPage() {
                return {
                  getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 100 * scale }),
                  render() {
                    renderCount++;
                    let rej!: (err: Error) => void;
                    const promise = renderCount === 1
                      ? new Promise<void>((_, reject) => { rej = reject; })
                      : Promise.resolve();
                    return {
                      promise,
                      cancel() {
                        rej?.(new Error("Cancelled"));
                      },
                    };
                  },
                  streamTextContent: () => ({
                    getReader: () => ({
                      async read() {
                        return { done: true, value: undefined };
                      },
                      async cancel() {},
                      releaseLock() {},
                    }),
                  }),
                  cleanup() {},
                };
              },
            }),
            async destroy() {},
          };
        },
      },
      async run(env) {
        const b = Buffer.from("%PDF");
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: b.length, ttl: 5000 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: b.toString("base64") });
        env.sendMessage({ id: "doc-1", type: "end" });
        await flush();
        // Second navigate while first render is pending triggers renderAgain & cancel
        env.sendMessage({ id: "doc-1", type: "navigate", page: 2, zoom: 1 });
        await flush();
        assert.equal(env.elements["page-text"].textContent, "No embedded text is available on this page.");
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "page", page: 2, pages: 2, zoom: 1 });
      },
    },
    {
      name: "TTL expiry timer clears and posts expired",
      async run(env) {
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: 4, ttl: 15 });
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "expired" });
      },
    },
    {
      name: "extend command refreshes active TTL without clearing rendered canvas and rejects over-budget TTL",
      async run(env) {
        const b = Buffer.from("%PDF");
        env.sendMessage({ id: "doc-1", type: "begin", kind: "pdf", mime: "application/pdf", length: b.length, ttl: 60 });
        env.sendMessage({ id: "doc-1", type: "chunk", sequence: 0, data: b.toString("base64") });
        env.sendMessage({ id: "doc-1", type: "end" });
        await flush();
        assert.equal(env.elements.content.hidden, false);
        // Extend lease before expiry
        env.sendMessage({ id: "doc-1", type: "extend", ttl: 300_000 });
        await new Promise((resolve) => setTimeout(resolve, 75));
        assert.equal(env.elements.content.hidden, false);
        assert.equal(env.sent.some((m) => m.type === "expired"), false);
        // Over-limit TTL fails closed
        env.sendMessage({ id: "doc-1", type: "extend", ttl: 300_001 });
        assert.deepEqual(env.sent.at(-1), { id: "doc-1", type: "error" });
        assert.equal(env.elements.content.hidden, true);
      },
    },
  ];

  for (const scenario of cases) {
    const env = createDomEnv(scenario.envOpts);
    try {
      rendererMain(DEFAULT_CONFIG);
      await scenario.run(env);
    } finally {
      env.cleanup();
    }
  }
});
