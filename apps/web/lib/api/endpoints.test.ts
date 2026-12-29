import { afterEach, describe, expect, it, vi } from "vitest";

import {
  downloadApiFile,
  downloadCauseListPdf,
  listClients,
  listMatters,
} from "@/lib/api/endpoints";

describe("downloadApiFile", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("falls back to a direct browser download when fetch is blocked", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await downloadApiFile("/api/matters/m-1/invoices/i-1/download", "invoice-i-1.pdf");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/matters/m-1/invoices/i-1/download",
      expect.objectContaining({
        credentials: "include",
        headers: { Accept: "*/*" },
      }),
    );
    expect(click).toHaveBeenCalledTimes(1);
    const link = document.querySelector("a");
    expect(link).toBeNull();
  });

  it("sends the double-submit CSRF token for cause-list PDF generation", async () => {
    document.cookie = "caseops_csrf=cause-list-csrf";
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cause-list");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(new Response("%PDF-1.7", {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="cause-list.pdf"',
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await downloadCauseListPdf({ date: "2026-07-10" });

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/cause-lists/download",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        headers: expect.objectContaining({
          "Content-Type": "application/json",
          "X-CSRF-Token": "cause-list-csrf",
        }),
      }),
    );
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("saves under the RFC 6266 name and gives an extensionless display name the content type's extension", async () => {
    vi.useFakeTimers();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:ip-version");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const saved: { name: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, attached: document.body.contains(this) });
    });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response("%PDF-1.7", {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": "attachment; filename*=utf-8''%E0%A4%86%E0%A4%A6%E0%A5%87%E0%A4%B6.pdf",
        },
      }))
      .mockResolvedValueOnce(new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } })));

    await downloadApiFile("/api/ip/documents/d-1/versions/1/download", "Opposition draft");
    await downloadApiFile("/api/ip/documents/d-1/versions/2/download", "Opposition draft");

    expect(saved).toEqual([
      { name: "आदेश.pdf", attached: true },
      { name: "Opposition draft.pdf", attached: true },
    ]);
    expect(document.querySelectorAll("a[download]")).toHaveLength(0);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it("extracts RFC 7807 problemType into ApiError on failed GET and POST downloads", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              detail: "Complete MFA step-up to continue. Purpose: billing_export.",
              type: "mfa_step_up_required",
            }),
            { status: 403, headers: { "content-type": "application/problem+json" } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              detail: "Complete MFA step-up to continue.",
              type: "mfa_step_up_required",
            }),
            { status: 403, headers: { "content-type": "application/problem+json" } },
          ),
        ),
    );

    await expect(
      downloadApiFile("/api/billing/statement", "statement.csv"),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      detail: "Complete MFA step-up to continue. Purpose: billing_export.",
      problemType: "mfa_step_up_required",
    });

    await expect(downloadCauseListPdf({ date: "2026-07-10" })).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      detail: "Complete MFA step-up to continue.",
      problemType: "mfa_step_up_required",
    });
  });

  it("retries GET and POST downloads once after single-flight 401 token refresh with fresh CSRF", async () => {
    window.localStorage.setItem("caseops.session.context", "{}");
    document.cookie = "caseops_csrf=stale-csrf";
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:refreshed");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const fetchMock = vi
      .fn()
      // GET download: 401 -> refresh 200 -> retry 200
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Expired token", type: "expired_token" }), {
          status: 401,
          headers: { "content-type": "application/problem+json" },
        }),
      )
      .mockImplementationOnce(async () => {
        document.cookie = "caseops_csrf=fresh-csrf";
        return new Response(
          JSON.stringify({
            access_token: "fresh-access-1",
            token_type: "bearer",
            company: {},
            user: {},
            membership: {},
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      })
      .mockResolvedValueOnce(
        new Response("csv-body", {
          status: 200,
          headers: {
            "content-type": "text/csv",
            "content-disposition": 'attachment; filename="statement.csv"',
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await downloadApiFile("/api/billing/statement", "statement.csv");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[1][0])).toContain("/api/auth/refresh");
    expect(click).toHaveBeenCalledTimes(1);

    // Wait a tick so inflightRefresh clears before testing POST download refresh
    await new Promise((resolve) => setTimeout(resolve, 10));

    document.cookie = "caseops_csrf=old-post-csrf";
    const postFetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Expired", type: "expired_token" }), {
          status: 401,
          headers: { "content-type": "application/problem+json" },
        }),
      )
      .mockImplementationOnce(async () => {
        document.cookie = "caseops_csrf=rotated-post-csrf";
        return new Response(
          JSON.stringify({
            access_token: "fresh-access-2",
            token_type: "bearer",
            company: {},
            user: {},
            membership: {},
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      })
      .mockResolvedValueOnce(
        new Response("%PDF-1.7", {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="cause-list.pdf"',
          },
        }),
      );
    vi.stubGlobal("fetch", postFetchMock);

    await downloadCauseListPdf({ date: "2026-07-10" });
    expect(postFetchMock).toHaveBeenCalledTimes(3);
    expect(postFetchMock.mock.calls[0][1]?.headers).toMatchObject({
      "X-CSRF-Token": "old-post-csrf",
    });
    expect(postFetchMock.mock.calls[2][1]?.headers).toMatchObject({
      "X-CSRF-Token": "rotated-post-csrf",
    });
    window.localStorage.clear();
  });
});

describe("Wave 1 listClients and listMatters query params and AbortSignal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps zero-arg listClients() hitting /api/clients/ and encodes q, limit, and forwards AbortSignal when provided", async () => {
    let observedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Response(JSON.stringify({ clients: [], next_cursor: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await listClients();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8000/api/clients/",
      expect.objectContaining({ credentials: "include" }),
    );

    const controller = new AbortController();
    fetchMock.mockImplementationOnce(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          observedSignal = init?.signal ?? undefined;
          observedSignal?.addEventListener("abort", () => {
            reject(observedSignal?.reason ?? new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    const pending = listClients({ q: "Rao & Co", limit: 10, signal: controller.signal });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8000/api/clients/?q=Rao+%26+Co&limit=10",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(observedSignal?.aborted).toBe(false);
    controller.abort(new DOMException("Cancelled", "AbortError"));
    expect(observedSignal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow();
  });

  it("forwards AbortSignal on listMatters alongside query parameters", async () => {
    let observedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init?.signal ?? undefined;
          observedSignal?.addEventListener("abort", () => {
            reject(observedSignal?.reason ?? new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const pending = listMatters({ q: "MAT-001", limit: 5 }, { signal: controller.signal });
    const [calledUrl] = fetchMock.mock.calls[0];
    const parsed = new URL(String(calledUrl));
    expect(parsed.pathname).toBe("/api/matters/");
    expect(parsed.searchParams.get("q")).toBe("MAT-001");
    expect(parsed.searchParams.get("limit")).toBe("5");
    expect(observedSignal?.aborted).toBe(false);
    controller.abort(new DOMException("Cancelled", "AbortError"));
    expect(observedSignal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow();
  });
});
