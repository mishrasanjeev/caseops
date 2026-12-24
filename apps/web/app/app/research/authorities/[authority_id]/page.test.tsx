/**
 * Aishwarya 2026-12-03 row 5: the case's Source must open the case document
 * with readable content and its pages, never a court profile error.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchAuthorityDocumentView: vi.fn(),
  saveBlob: vi.fn(),
  from: "/app/courts/delhi-hc" as string | null,
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchAuthorityDocumentView: mocks.fetchAuthorityDocumentView,
}));
vi.mock("@/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/download")>()),
  saveBlob: mocks.saveBlob,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ authority_id: "auth-ashok" }),
  useSearchParams: () => new URLSearchParams(mocks.from ? { from: mocks.from } : {}),
}));

import AuthorityViewerPage from "@/app/app/research/authorities/[authority_id]/page";

const FILE_NAME = "DLHC010459842019_1_2023-02-14.pdf";
const TITLE = "ASHOK KUMAR vs MUNICIPAL CORPORATION OF DELHI & ORS";

const VIEW = {
  id: "auth-ashok",
  title: TITLE,
  court_name: "Delhi High Court",
  forum_level: "high_court",
  document_type: "judgment",
  bench_name: "Hon'ble Mr. Justice Sachin Datta",
  judges: ["Hon'ble Mr. Justice Sachin Datta"],
  decision_date: "2023-02-14",
  case_reference: "W.P.(C) 4521/2019",
  case_number: "W.P.(C) 4521/2019",
  neutral_citation: null,
  sections_cited: ["Section 343 Delhi Municipal Corporation Act, 1957"],
  summary: "The petitioner challenges the demolition notice.",
  source: "ecourts-hc",
  source_label:
    "High Court judgment PDF from a public bulk mirror of court-published judgments",
  source_file_name: FILE_NAME,
  original_file_retained: false,
  provenance_note: `Indexed from the court-published PDF '${FILE_NAME}'. CaseOps kept the text extracted from it; the original PDF file was not retained, so there is no file to download here. Page divisions follow the page numbers printed in the judgment.`,
  source_action: {
    state: "blocked",
    label: "Open source",
    open_url: null,
    source_reference: FILE_NAME,
    reason:
      "This source is recorded as a file name or reference, not a web link, so there is nothing to open.",
    opens_new_tab: true,
    target_type: "authority_document",
    target_id: "auth-ashok",
  },
  legal_review_status: "unreviewed",
  text_state: "available",
  text_withheld_reason: null,
  page_boundaries: "source_page_markers",
  stated_page_count: 3,
  pages: [
    {
      page_number: 1,
      text: `IN THE HIGH COURT OF DELHI AT NEW DELHI\n${TITLE}\n1. The petitioner challenges the demolition notice.\nW.P.(C) 4521/2019 Page 1 of 3`,
    },
    {
      page_number: 2,
      text: "2. The respondents submit that the construction was unauthorised.\nW.P.(C) 4521/2019 Page 2 of 3",
    },
    {
      page_number: 3,
      text: "4. The writ petition is disposed of with liberty to seek regularisation.\nW.P.(C) 4521/2019 Page 3 of 3",
    },
  ],
  text_char_count: 320,
  text_truncated: false,
  ingested_at: "2026-11-30T10:00:00Z",
  retrieved_at: null,
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthorityViewerPage />
    </QueryClientProvider>,
  );
}

describe("Authority judgment viewer", () => {
  beforeEach(() => {
    mocks.fetchAuthorityDocumentView.mockReset();
    mocks.saveBlob.mockReset();
    mocks.from = "/app/courts/delhi-hc";
  });

  it("shows the selected case's identity and readable text page by page", async () => {
    mocks.fetchAuthorityDocumentView.mockResolvedValue(VIEW);
    const { container } = renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: TITLE })).toBeInTheDocument();
    expect(mocks.fetchAuthorityDocumentView).toHaveBeenCalledWith("auth-ashok");
    expect(screen.queryByText(/Court not found/i)).toBeNull();

    const details = screen.getByRole("complementary", { name: "Case details" });
    expect(within(details).getAllByText("Delhi High Court").length).toBeGreaterThan(0);
    expect(within(details).getByText("Hon'ble Mr. Justice Sachin Datta")).toBeInTheDocument();
    expect(within(details).getByText("14-02-2023")).toBeInTheDocument();
    expect(screen.getByText(/Decided 14-02-2023/)).toBeInTheDocument();
    expect(within(details).getByText("W.P.(C) 4521/2019")).toBeInTheDocument();

    // AISH-02: downloaded .txt export also formats decision_date as DD-MM-YYYY.
    fireEvent.click(screen.getByTestId("authority-viewer-download"));
    expect(mocks.saveBlob).toHaveBeenCalledTimes(1);
    const downloadedBlob = mocks.saveBlob.mock.calls[0][0] as Blob;
    const exportedText = await downloadedBlob.text();
    expect(exportedText).toContain("Decided 14-02-2023");
    expect(exportedText).not.toContain("Decided 2023-02-14");

    const pages = screen.getAllByTestId("authority-viewer-page");
    expect(pages).toHaveLength(3);
    expect(within(pages[0]).getByText("Page 1 of 3")).toBeInTheDocument();
    expect(pages[0]).toHaveTextContent("challenges the demolition notice");
    expect(pages[2]).toHaveTextContent("disposed of with liberty");
    expect(screen.getByRole("region", { name: "Page 2 of 3" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Judgment pages" })).toBeInTheDocument();

    // Provenance is honest, and the stored file name is text, not a link.
    const provenance = screen.getByTestId("authority-viewer-provenance");
    expect(provenance).toHaveTextContent("not retained");
    expect(within(provenance).getByText(FILE_NAME).closest("a")).toBeNull();
    expect(within(provenance).getByTestId("source-action-blocked")).toHaveTextContent(
      "not a web link",
    );
    for (const anchor of Array.from(container.querySelectorAll("a[href]"))) {
      const href = anchor.getAttribute("href") ?? "";
      expect(href, href).toMatch(/^(\/(?!\/)|https?:\/\/|#authority-page-\d+$)/);
      expect(href, href).not.toContain(".pdf");
    }

    expect(screen.getByRole("link", { name: /Back to court profile/ })).toHaveAttribute(
      "href",
      "/app/courts/delhi-hc",
    );
  });

  it("opens a verified official source only through the audited source action", async () => {
    mocks.fetchAuthorityDocumentView.mockResolvedValue({
      ...VIEW,
      source_file_name: null,
      source_action: {
        state: "available",
        label: "Open source",
        open_url: "/api/source-actions/targets/authority_document/auth-ashok/open",
        source_reference: "https://www.sci.gov.in/judgment/77.pdf",
        reason: null,
        opens_new_tab: true,
        target_type: "authority_document",
        target_id: "auth-ashok",
      },
    });
    renderPage();
    const open = await screen.findByTestId("source-action-open");
    expect(open.getAttribute("href")).toContain(
      "/api/source-actions/targets/authority_document/auth-ashok/open?origin=research",
    );
  });

  it("explains withheld text and never renders pages it was not sent", async () => {
    mocks.fetchAuthorityDocumentView.mockResolvedValue({
      ...VIEW,
      text_state: "withheld",
      text_withheld_reason:
        "The licence for this source does not currently permit displaying its text in CaseOps.",
      pages: [],
      summary: null,
      text_char_count: 0,
    });
    renderPage();
    expect(await screen.findByText("The judgment text is not shown")).toBeInTheDocument();
    expect(screen.getByText(/licence for this source/)).toBeInTheDocument();
    expect(screen.queryAllByTestId("authority-viewer-page")).toHaveLength(0);
  });

  it("returns only to an in-app court or research page", async () => {
    mocks.fetchAuthorityDocumentView.mockResolvedValue(VIEW);
    for (const from of ["https://evil.example/x", "//evil.example", "/app/admin", null]) {
      mocks.from = from;
      const { unmount } = renderPage();
      expect(await screen.findByRole("link", { name: /Back to research/ })).toHaveAttribute(
        "href",
        "/app/research",
      );
      unmount();
    }
  });

  it("shows a load error instead of a court-profile error for an unknown id", async () => {
    mocks.fetchAuthorityDocumentView.mockRejectedValue(new Error("Authority not found."));
    renderPage();
    expect(await screen.findByText("Could not load this judgment")).toBeInTheDocument();
    expect(screen.queryByText(/Court not found/i)).toBeNull();
  });

  it("BUG-03: displays an honest OCR/CID encoding warning banner without altering judgment text", async () => {
    const rawPageText = "न्यायनि(cid:21)र्ण(cid:23)य और अलिKकार पर विचार किया गया।";
    mocks.fetchAuthorityDocumentView.mockResolvedValue({
      ...VIEW,
      has_ocr_encoding_artifacts: true,
      text_quality_warning:
        "The extracted text layer contains PDF font-encoding (CID) or OCR artifacts. Verify key passages against the official court copy.",
      pages: [{ page_number: 1, text: rawPageText }],
    });
    renderPage();
    const warning = await screen.findByTestId("authority-viewer-ocr-warning");
    expect(warning).toHaveTextContent(/font-encoding \(CID\) or OCR artifacts/i);
    expect(screen.getByTestId("authority-viewer-page")).toHaveTextContent(rawPageText);
  });

  it("supports sticky compact reader bar Page Jump, Find in judgment highlighting + match navigation, and 72ch serif typography", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    mocks.fetchAuthorityDocumentView.mockResolvedValue(VIEW);
    renderPage();

    expect(await screen.findByRole("heading", { level: 1, name: TITLE })).toBeInTheDocument();

    const readerBar = screen.getByTestId("authority-sticky-reader-bar");
    expect(readerBar).toHaveClass("sticky", "top-0", "z-10");
    expect(screen.getByRole("navigation", { name: "Judgment pages" })).toBeInTheDocument();

    // Verify 72ch reading typography on page text container
    const pages = screen.getAllByTestId("authority-viewer-page");
    // Option A: long judgments read in Geist at 16/27, not a serif.
    const proseBlock = pages[0].querySelector(".max-w-\\[72ch\\]");
    expect(proseBlock).toHaveClass("max-w-[72ch]", "text-base", "leading-[1.7]");
    expect(proseBlock?.className).not.toMatch(/font-serif/);

    // Page Jump select scrolls and transfers focus to #authority-page-3
    const pageSelect = screen.getByTestId("authority-page-jump-select");
    fireEvent.change(pageSelect, { target: { value: "3" } });
    expect(scrollSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(document.getElementById("authority-page-3"));

    // Find in judgment highlights every occurrence and navigates Next / Previous
    const findInput = screen.getByTestId("authority-find-input");
    fireEvent.change(findInput, { target: { value: "W.P.(C) 4521/2019" } });

    const matches = screen.getAllByTestId("authority-find-match");
    expect(matches).toHaveLength(3);
    expect(screen.getByTestId("authority-find-count")).toHaveTextContent("1 of 3");
    expect(matches[0]).toHaveAttribute("data-active-match", "true");

    fireEvent.click(screen.getByTestId("authority-find-next"));
    expect(screen.getByTestId("authority-find-count")).toHaveTextContent("2 of 3");
    expect(screen.getAllByTestId("authority-find-match")[1]).toHaveAttribute(
      "data-active-match",
      "true",
    );

    fireEvent.click(screen.getByTestId("authority-find-prev"));
    expect(screen.getByTestId("authority-find-count")).toHaveTextContent("1 of 3");
  });
});
