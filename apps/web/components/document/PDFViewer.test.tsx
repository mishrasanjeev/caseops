import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const documentInput = vi.hoisted(() => vi.fn());
const documentOptions = vi.hoisted(() => vi.fn());
const pageRenderAnnotationLayer = vi.hoisted(() => vi.fn());
const reportedPages = vi.hoisted(() => ({ current: null as number | null }));
const mockGetPage = vi.hoisted(() => ({
  current: null as
    | ((
        p: number,
      ) => Promise<{
        getTextContent: () => Promise<{ items: Array<{ str: string }> }>;
      }>)
    | null,
}));

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document: ({
    children,
    file,
    options,
    onLoadSuccess,
  }: {
    children: ReactNode;
    file: unknown;
    options?: unknown;
    onLoadSuccess?: (doc: {
      numPages: number;
      getPage?: (
        p: number,
      ) => Promise<{
        getTextContent: () => Promise<{ items: Array<{ str: string }> }>;
      }>;
    }) => void;
  }) => {
    documentInput(file);
    documentOptions(options);
    useEffect(() => {
      if (reportedPages.current !== null) {
        onLoadSuccess?.({
          numPages: reportedPages.current,
          ...(mockGetPage.current ? { getPage: mockGetPage.current } : {}),
        });
      }
    }, [onLoadSuccess]);
    return <div data-testid="mock-pdf-document">{children}</div>;
  },
  Page: ({
    pageNumber,
    scale,
    renderAnnotationLayer,
    customTextRenderer,
  }: {
    pageNumber: number;
    scale?: number;
    renderAnnotationLayer?: boolean;
    customTextRenderer?: (item: { str: string }) => string;
  }) => {
    pageRenderAnnotationLayer(renderAnnotationLayer);
    return (
      <div>
        <canvas
          data-testid="mock-pdf-page"
          data-page-number={pageNumber}
          data-scale={scale}
        />
        {customTextRenderer ? (
          <div
            data-testid="mock-text-layer"
            data-rendered={customTextRenderer({ str: "Order <1> & 'stay' (a+b)" })}
          />
        ) : null}
      </div>
    );
  },
}));

import { PDFViewer } from "@/components/document/PDFViewer";

describe("PDFViewer", () => {
  beforeEach(() => {
    documentInput.mockReset();
    documentOptions.mockReset();
    pageRenderAnnotationLayer.mockReset();
    reportedPages.current = null;
    mockGetPage.current = null;
  });

  it("BUG-038: exposes the original PDF bytes via open and download links", async () => {
    const url = "https://api.caseops.ai/api/matters/m-1/attachments/a-1/download";
    render(<PDFViewer url={url} filename="signed-order.pdf" />);

    await waitFor(() =>
      expect(screen.getByTestId("pdf-viewer")).toBeInTheDocument(),
    );
    const openOriginal = screen.getByTestId("pdf-open-original");
    const downloadOriginal = screen.getByTestId("pdf-download-original");

    expect(openOriginal).toHaveAttribute("href", url);
    expect(openOriginal).toHaveAttribute("target", "_blank");
    expect(downloadOriginal).toHaveAttribute("href", url);
    expect(downloadOriginal).toHaveAttribute("download", "signed-order.pdf");
    expect(documentInput).toHaveBeenLastCalledWith({ url, withCredentials: true });
    expect(documentOptions).toHaveBeenLastCalledWith({
      isEvalSupported: false,
      enableScripting: false,
      enableXfa: false,
    });
  });

  it("passes authorized bytes directly to the renderer without a blob-URL fetch", () => {
    const file = new Blob(["synthetic private PDF"], { type: "application/pdf" });
    render(<PDFViewer url="blob:authorized-preview" file={file} allowDownload={false} />);
    expect(documentInput).toHaveBeenLastCalledWith(file);
    expect(screen.queryByTestId("pdf-open-original")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pdf-download-original")).not.toBeInTheDocument();
  });

  it("keeps its own page when uncontrolled", async () => {
    reportedPages.current = 3;
    render(<PDFViewer url="https://api.caseops.ai/x.pdf" />);
    await waitFor(() =>
      expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "1"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "2");
    fireEvent.keyDown(screen.getByTestId("pdf-viewer"), { key: "ArrowRight" });
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "3");
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "2");
  });

  it("handles keyboard zoom/paging, ignores input key events, jumps via page input, searches text, and renders annotations", async () => {
    reportedPages.current = 4;
    render(
      <PDFViewer
        url="https://api.caseops.ai/x.pdf"
        annotations={[
          { id: "a-flag", kind: "flag", page: 1, bbox: [10, 20, 100, 40], body: "Critical clause" },
          { id: "a-note", kind: "note", page: 1, bbox: [15, 50, 80, 70], body: null },
          { id: "a-hl", kind: "highlight", page: 1, bbox: [20, 80, 90, 100] },
          { id: "a-custom", kind: "highlight", page: 1, bbox: [20, 110, 22, 112], color: "rgba(0,0,0,0.2)" },
          { id: "a-other-page", kind: "note", page: 2, bbox: [0, 0, 10, 10] },
        ]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "1"),
    );

    expect(screen.getAllByRole("note")).toHaveLength(4);
    expect(pageRenderAnnotationLayer).toHaveBeenLastCalledWith(false);
    // Without a search query, customTextRenderer must be omitted so react-pdf never invokes innerHTML.
    expect(screen.queryByTestId("mock-text-layer")).not.toBeInTheDocument();

    const viewer = screen.getByTestId("pdf-viewer");
    fireEvent.keyDown(viewer, { key: "+" });
    expect(screen.getByText("110%")).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: "-" });
    expect(screen.getByText("100%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("110%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("100%")).toBeInTheDocument();

    const pageInput = screen.getByLabelText("Page number");
    fireEvent.keyDown(pageInput, { key: "ArrowRight" });
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "1");
    fireEvent.change(pageInput, { target: { value: "3" } });
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "3");
    fireEvent.keyDown(viewer, { key: "PageUp" });
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "2");
    fireEvent.keyDown(viewer, { key: "PageDown" });
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "3");

    const searchInput = screen.getByLabelText("Search in document");
    fireEvent.change(searchInput, { target: { value: "(a+b)" } });
    expect(screen.getByTestId("mock-text-layer").getAttribute("data-rendered")).toContain(
      "<mark>(a+b)</mark>",
    );
    expect(screen.getByTestId("mock-text-layer").getAttribute("data-rendered")).toContain(
      "&lt;1&gt; &amp; &#039;stay&#039;",
    );
    fireEvent.submit(searchInput.closest("form")!);
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "4");
    expect(screen.getByText(/Search match: #2/)).toBeInTheDocument();
  });

  it("shows the controlled page and reports page requests instead of moving itself", async () => {
    reportedPages.current = 4;
    const onPageChange = vi.fn();
    const onNumPages = vi.fn();
    const { rerender } = render(
      <PDFViewer
        url="https://api.caseops.ai/x.pdf"
        page={2}
        onPageChange={onPageChange}
        onNumPages={onNumPages}
      />,
    );
    await waitFor(() => expect(onNumPages).toHaveBeenCalledWith(4));
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "2");

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPageChange).toHaveBeenLastCalledWith(3);
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "2");
    fireEvent.keyDown(screen.getByTestId("pdf-viewer"), { key: "ArrowLeft" });
    expect(onPageChange).toHaveBeenLastCalledWith(1);

    rerender(
      <PDFViewer
        url="https://api.caseops.ai/x.pdf"
        page={4}
        onPageChange={onPageChange}
        onNumPages={onNumPages}
      />,
    );
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute("data-page-number", "4");
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("jumps directly to the page matching extracted pdfjs text, surfaces no-matches feedback, and opens keyboard/click annotation popovers", async () => {
    reportedPages.current = 4;
    const pages: Record<number, string> = {
      1: "Cover page and index of annexures",
      2: "Factual background and correspondence",
      3: "Interim injunction order under Order XXXIX Rule 1 CPC",
      4: "Certificate of counsel",
    };
    mockGetPage.current = async (p: number) => ({
      getTextContent: async () => ({
        items: [{ str: pages[p] ?? "" }],
      }),
    });

    render(
      <PDFViewer
        url="https://api.caseops.ai/order.pdf"
        annotations={[
          {
            id: "ann-1",
            page: 1,
            kind: "note",
            bbox: [10, 20, 150, 60],
            body: "Verify limitation date against registry stamp.",
          },
        ]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute(
        "data-page-number",
        "1",
      ),
    );

    // Click annotation box -> opens accessible popover; Escape closes it
    const annotationNote = screen.getByRole("note", {
      name: /Verify limitation date/i,
    });
    fireEvent.click(annotationNote);
    expect(
      screen.getByTestId("pdf-active-annotation-popover"),
    ).toHaveTextContent("Verify limitation date against registry stamp.");
    fireEvent.keyDown(annotationNote, { key: "Escape" });
    expect(screen.queryByTestId("pdf-active-annotation-popover")).toBeNull();

    // Wait for async text extraction to settle, then search for text on page 3
    const searchInput = screen.getByLabelText("Search in document");
    await waitFor(() => {
      fireEvent.change(searchInput, {
        target: { value: "Order XXXIX" },
      });
      fireEvent.submit(searchInput.closest("form")!);
      expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute(
        "data-page-number",
        "3",
      );
    });

    // Non-existent query shows "No matches found" without advancing the page
    fireEvent.change(searchInput, {
      target: { value: "nonexistent_term_xyz" },
    });
    fireEvent.submit(searchInput.closest("form")!);
    expect(screen.getByText(/No matches found/i)).toBeInTheDocument();
    expect(screen.getByTestId("mock-pdf-page")).toHaveAttribute(
      "data-page-number",
      "3",
    );
  });
});
