// BUG-001 (Ram, 2026-12-02): after OCR of a scanned document the renditions
// page printed raw "<table><tr><td>" for tables. The API now returns table
// blocks and table paragraphs as rows of cell text; the page must draw real
// tables (never via innerHTML) and copy readable, tab-separated text.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listMock, detailMock, useCapabilityMock, toastSuccess, toastError } = vi.hoisted(() => ({
  listMock: vi.fn(),
  detailMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  listAttachmentRenditions: listMock,
  fetchAttachmentRendition: detailMock,
  retryAttachmentRendition: vi.fn(),
  reviewAttachmentRendition: vi.fn(),
  createRenditionTranslation: vi.fn(),
  downloadAttachmentRendition: vi.fn(),
  fetchMatterAttachmentBlob: vi.fn(),
  matterAttachmentDownloadUrl: () => "http://api.test/download",
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m1", attachment_id: "a1" }),
}));

vi.mock("next/dynamic", () => ({
  default: () =>
    function PDFViewerStub() {
      return <div data-testid="pdf-viewer-stub" />;
    },
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

import AttachmentRenditionsPage from "@/app/app/matters/[id]/documents/[attachment_id]/renditions/page";

const TAGS = /<\/?(table|thead|tbody|tr|td|th|br|p|b)\b/i;
const now = "2026-12-02T10:00:00Z";
const ROWS = [
  ["Particulars", "Amount"],
  ["Court fee", "1,000"],
  ["Process fee\n(paid)", "500"],
  ["Total & payable: 1,500", ""],
];
const PAGE_TEXT =
  "ORDER dated 12.03.2023\n\nParticulars\tAmount\nCourt fee\t1,000\nProcess fee (paid)\t500\n" +
  "Total & payable: 1,500\t\n\nSection 3 < Section 5 & costs follow.";

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: "ocr-1", company_id: "c1", matter_id: "m1", attachment_id: "a1", source_rendition_id: null,
    kind: "ocr", version: 1, status: "ocr_completed", review_status: "unreviewed",
    source_language: "en", target_language: null, chain_target_language: null, provider: "sarvam",
    model: null, page_count: 2, pages_ok: 2, pages_review: 0, pages_failed: 0, error_code: null,
    error_message: null, has_output_file: false, output_size_bytes: null, requested_by_name: "Ram",
    reviewed_by_name: null, reviewed_at: null, review_note: null, retry_allowed: false,
    created_at: now, updated_at: now, completed_at: now,
    ...overrides,
  };
}

const providers = {
  ocr_provider_available: true, ocr_unavailable_reason: null, translation_available: true,
  translation_unavailable_reason: null, third_party_processing_permitted: true,
  ocr_languages: ["en", "hi"], translation_pairs: [{ source: "en", target: "hi" }],
};

function setVersion(version: Record<string, unknown>, pages: unknown[]) {
  listMock.mockResolvedValue({ attachment_id: "a1", providers, renditions: [version] });
  detailMock.mockResolvedValue({
    ...version, attachment_filename: "scan.pdf", failed_pages: [], review_pages: [], pages,
  });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AttachmentRenditionsPage />
    </QueryClientProvider>,
  );
}

function cellTexts(table: HTMLElement, selector: string): string[] {
  return Array.from(table.querySelectorAll(selector)).map((cell) => cell.textContent ?? "");
}

describe("renditions page tables (BUG-001)", () => {
  beforeEach(() => {
    for (const mock of [listMock, detailMock, useCapabilityMock, toastSuccess, toastError]) mock.mockReset();
    useCapabilityMock.mockImplementation(() => false);
  });

  it("draws an OCR table block as a table, copies readable text, and never shows tags", async () => {
    setVersion(summary(), [
      {
        page: 1, source: "ocr", status: "ok", reasons: [], text: PAGE_TEXT, char_count: PAGE_TEXT.length,
        blocks_truncated: false,
        blocks: [
          { tag: "headline", text: "ORDER dated 12.03.2023", confidence: 0.97, table: null, table_header: false },
          { tag: "table", text: "Particulars\tAmount", confidence: 0.95, table: ROWS, table_header: true },
          { tag: "paragraph", text: "Section 3 < Section 5 & costs follow.", confidence: 0.96, table: null },
        ],
        paragraphs: [],
      },
      {
        // Capped block list: the complete page text is shown instead.
        page: 2, source: "ocr", status: "ok", reasons: [], text: "Full page two text", char_count: 18,
        blocks_truncated: true,
        blocks: [{ tag: "table", text: "x", confidence: 0.9, table: [["only", "part"]], table_header: false }],
        paragraphs: [],
      },
    ]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { container } = renderPage();

    const region = await screen.findByTestId("renditions-ocr-table");
    expect(region).toHaveAttribute("role", "region");
    expect(region).toHaveClass("overflow-x-auto", "max-w-full");
    const table = within(region).getByRole("table");
    expect(cellTexts(table, "thead th")).toEqual(["Particulars", "Amount"]);
    expect(within(table).getAllByRole("columnheader")).toHaveLength(2);
    expect(cellTexts(table, "tbody tr:nth-child(1) td")).toEqual(["Court fee", "1,000"]);
    expect(cellTexts(table, "tbody tr:nth-child(2) td")).toEqual(["Process fee\n(paid)", "500"]);
    expect(cellTexts(table, "tbody tr:nth-child(3) td")).toEqual(["Total & payable: 1,500", ""]);
    const ocrText = screen.getByTestId("renditions-ocr-text");
    expect(ocrText).toHaveTextContent("ORDER dated 12.03.2023");
    expect(ocrText).toHaveTextContent("Section 3 < Section 5 & costs follow.");
    expect(container.textContent ?? "").not.toMatch(TAGS);

    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByTestId("renditions-copy-page"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PAGE_TEXT));
    expect(writeText.mock.calls[0][0]).not.toMatch(TAGS);

    await user.click(screen.getByTestId("renditions-next-page"));
    expect(screen.getByTestId("renditions-ocr-text")).toHaveTextContent("Full page two text");
    expect(screen.queryByTestId("renditions-ocr-table")).toBeNull();
  });

  it("draws source and translated tables side by side and copies the translated rows", async () => {
    const translated = [
      ["विवरण", "राशि"],
      ["न्यायालय शुल्क", "1,000"],
      ["प्रक्रिया शुल्क\n(भुगतान)", "500"],
      ["कुल देय: 1,500", ""],
    ];
    setVersion(
      summary({ id: "tr-1", kind: "translation", source_rendition_id: "ocr-1", target_language: "hi" }),
      [{
        page: 1, source: "ocr", status: "ok", reasons: [], char_count: 40, blocks: [],
        paragraphs: [
          { index: 0, kind: "headline", source: "ORDER", translated: "आदेश", flags: [] },
          {
            index: 1, kind: "table", source: "Particulars\tAmount", translated: "विवरण\tराशि",
            source_table: ROWS, translated_table: translated, table_header: true, flags: [],
          },
        ],
      }],
    );
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { container } = renderPage();

    const source = within(await screen.findByTestId("renditions-source-table")).getByRole("table");
    const target = within(screen.getByTestId("renditions-translated-table")).getByRole("table");
    expect(cellTexts(source, "thead th")).toEqual(["Particulars", "Amount"]);
    expect(cellTexts(target, "thead th")).toEqual(["विवरण", "राशि"]);
    expect(cellTexts(target, "tbody td")).toEqual([
      "न्यायालय शुल्क", "1,000", "प्रक्रिया शुल्क\n(भुगतान)", "500", "कुल देय: 1,500", "",
    ]);
    expect(container.textContent ?? "").not.toMatch(TAGS);

    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByTestId("renditions-copy-page"));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "आदेश\n\nविवरण\tराशि\nन्यायालय शुल्क\t1,000\nप्रक्रिया शुल्क (भुगतान)\t500\nकुल देय: 1,500\t",
      ),
    );
    expect(writeText.mock.calls[0][0]).not.toMatch(TAGS);
  });

  it("draws a table without a header row as body rows only", async () => {
    setVersion(summary({ page_count: 1 }), [{
      page: 1, source: "ocr", status: "ok", reasons: [], text: "A\tB\n1", char_count: 5,
      blocks: [{ tag: "table", text: "A\tB\n1", confidence: 0.9, table: [["A", "B"], ["1"]], table_header: false }],
      paragraphs: [],
    }]);
    renderPage();
    const table = within(await screen.findByTestId("renditions-ocr-table")).getByRole("table");
    expect(table.querySelector("thead")).toBeNull();
    // A ragged row is padded so every row keeps the column count.
    expect(cellTexts(table, "tbody td")).toEqual(["A", "B", "1", ""]);
  });
});
