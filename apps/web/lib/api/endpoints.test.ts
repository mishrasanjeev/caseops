import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadApiFile, downloadCauseListPdf } from "@/lib/api/endpoints";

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
});
