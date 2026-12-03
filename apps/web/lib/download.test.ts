import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fileNameFromDisposition, hasFileExtension, safeDownloadName, saveBlob } from "./download";

describe("saveBlob (Bug-006 sweep)", () => {
  const create = vi.fn((_blob: Blob) => "blob:file");
  const revoke = vi.fn();
  let observed: { name: string; attached: boolean }[] = [];
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    create.mockClear();
    revoke.mockClear();
    observed = [];
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      observed.push({ name: this.download, attached: document.body.contains(this) });
    });
  });
  afterEach(() => {
    clickSpy.mockRestore();
    vi.useRealTimers();
  });

  it("clicks an attached anchor, removes it, and revokes the URL only after the browser took the file", () => {
    saveBlob(new Blob(["text"], { type: "text/plain" }), "conversation.txt");
    expect(observed).toEqual([{ name: "conversation.txt", attached: true }]);
    expect(document.querySelectorAll("a[download]")).toHaveLength(0);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith("blob:file");
  });

  it("refuses a name without a file extension", () => {
    expect(() => saveBlob(new Blob(["x"]), "notice-document")).toThrow(/no file extension/);
    expect(create).not.toHaveBeenCalled();
  });
});

describe("download names", () => {
  it("reads RFC 6266 filename* before filename and keeps names file-system safe", () => {
    expect(fileNameFromDisposition("attachment; filename=\"INV-0001.pdf\"", "f.pdf")).toBe("INV-0001.pdf");
    expect(
      fileNameFromDisposition("attachment; filename=\"a.pdf\"; filename*=UTF-8''%E0%A4%A8%E0%A5%8B%E0%A4%9F%E0%A4%BF%E0%A4%B8.pdf", "f.pdf"),
    ).toBe("नोटिस.pdf");
    expect(fileNameFromDisposition("attachment; filename=plain.csv", "f.csv")).toBe("plain.csv");
    expect(fileNameFromDisposition(null, "fallback.pdf")).toBe("fallback.pdf");
    expect(fileNameFromDisposition("attachment; filename=\"no-extension\"", "fallback.pdf")).toBe("fallback.pdf");
    expect(safeDownloadName("a/b:c*?.pdf", "x.pdf")).toBe("a-b-c-.pdf");
    expect(hasFileExtension("caseops-conversation.txt")).toBe(true);
    expect(hasFileExtension("caseops-conversation")).toBe(false);
  });
});

describe("what counts as an extension (review finding, 2026-12-03)", () => {
  it("does not treat a date or word suffix as a file type, and adds the content type's extension", async () => {
    const { nameWithExtension } = await import("./download");
    expect(hasFileExtension("Notice dt 12.03.2024")).toBe(false);
    expect(hasFileExtension("PAN.Card")).toBe(false);
    expect(nameWithExtension("Notice dt 12.03.2024", "application/pdf", "notice.pdf")).toBe("Notice dt 12.03.2024.pdf");
    expect(nameWithExtension("PAN.Card", "image/png", "kyc.bin")).toBe("PAN.Card.png");
    expect(() => saveBlob(new Blob(["x"]), "Notice dt 12.03.2024")).toThrow(/no file extension/);
  });

  it("shortens a long name's stem and keeps its extension", () => {
    const name = safeDownloadName(`${"Ordersheet ".repeat(30)}final.pdf`, "fallback.pdf");
    expect(name.length).toBeLessThanOrEqual(150);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});
