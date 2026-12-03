import { describe, expect, it } from "vitest";

import { nameWithExtension } from "./download";

describe("nameWithExtension (Bug-006 sweep)", () => {
  it("keeps a stored name that already has an extension, made file-system safe", () => {
    expect(nameWithExtension("PAN card.pdf", "image/png", "kyc-document.bin")).toBe("PAN card.pdf");
    expect(nameWithExtension("a/b:c.docx", null, "x.bin")).toBe("a-b-c.docx");
  });

  it("adds the content type's extension to a name that has none", () => {
    expect(nameWithExtension("PAN card", "image/png", "kyc-document.bin")).toBe("PAN card.png");
    expect(nameWithExtension("Opposition draft", "application/pdf; charset=binary", "x.bin")).toBe("Opposition draft.pdf");
    expect(
      nameWithExtension("notice-document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "notice-document.pdf"),
    ).toBe("notice-document.docx");
    expect(nameWithExtension(null, "text/csv", "report.bin")).toBe("report.csv");
    expect(nameWithExtension("   ", "image/jpeg", "scan.bin")).toBe("scan.jpg");
  });

  it("falls back when neither the name nor the content type gives a type", () => {
    expect(nameWithExtension("legacy upload", "application/octet-stream", "contract-document.bin")).toBe("contract-document.bin");
    expect(nameWithExtension(undefined, "", "notice-document.pdf")).toBe("notice-document.pdf");
  });

  it("keeps the extension when a long name is shortened", () => {
    const name = nameWithExtension("x".repeat(400), "application/pdf", "f.bin");
    expect(name.endsWith(".pdf")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(150);
  });
});
