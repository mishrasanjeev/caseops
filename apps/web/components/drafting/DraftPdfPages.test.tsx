import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { isBlob, loadFromFile } from "react-pdf/dist/shared/utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DraftPdfPages from "./DraftPdfPages";

const { documentInput, mockMode } = vi.hoisted(() => ({
  documentInput: vi.fn(),
  mockMode: {
    loadPages: 0 as number,
    loadError: false,
    renderError: false,
  },
}));

let resizeCb: ((entries: Array<{ contentRect: { width: number } }>) => void) | null = null;

vi.mock("react-pdf", () => ({
  Document: ({
    file,
    children,
    onLoadSuccess,
    onLoadError,
  }: {
    file: Blob;
    children?: ReactNode;
    onLoadSuccess?: (info: { numPages: number }) => void;
    onLoadError?: () => void;
  }) => {
    documentInput(file);
    useEffect(() => {
      if (mockMode.loadError) {
        onLoadError?.();
      } else if (mockMode.loadPages > 0) {
        onLoadSuccess?.({ numPages: mockMode.loadPages });
      }
    }, [onLoadError, onLoadSuccess]);
    return <div data-testid="mock-doc">{children}</div>;
  },
  Page: ({
    pageNumber,
    width,
    onRenderError,
    onRenderSuccess,
    onRenderTextLayerSuccess,
  }: {
    pageNumber: number;
    width: number;
    onRenderError?: () => void;
    onRenderSuccess?: () => void;
    onRenderTextLayerSuccess?: () => void;
  }) => {
    useEffect(() => {
      if (mockMode.renderError) {
        onRenderError?.();
      } else {
        onRenderSuccess?.();
        onRenderTextLayerSuccess?.();
      }
    }, [onRenderError, onRenderSuccess, onRenderTextLayerSuccess, pageNumber]);
    return <div data-testid="mock-page" data-page={pageNumber} data-width={width} />;
  },
  pdfjs: { GlobalWorkerOptions: {} },
}));

describe("BUG001 CSP-safe PDF source boundary", () => {
  beforeEach(() => {
    documentInput.mockClear();
    mockMode.loadPages = 0;
    mockMode.loadError = false;
    mockMode.renderError = false;
    resizeCb = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: typeof resizeCb) {
          resizeCb = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("CSP blocks blob URL connections")));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes the authorized Blob to Document and reads complete bytes through React-PDF's real FileReader boundary", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 0, 255, 10]);
    const file = new Blob([bytes], { type: "application/pdf" });
    render(<DraftPdfPages file={file} />);
    const source = documentInput.mock.calls[0][0];
    expect(source).toBe(file);
    expect(isBlob(source)).toBe(true);
    expect(new Uint8Array(await loadFromFile(source))).toEqual(bytes);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("resolves replacement profile bytes instead of retaining the previous source", async () => {
    const first = new Blob(["%PDF-first-profile"], { type: "application/pdf" });
    const second = new Blob(["%PDF-selected-profile"], { type: "application/pdf" });
    const view = render(<DraftPdfPages key="first" file={first} />);
    expect(documentInput).toHaveBeenCalledTimes(1);
    view.rerender(<DraftPdfPages key="second" file={second} />);
    expect(documentInput).toHaveBeenCalledTimes(2);
    const source = documentInput.mock.calls[1][0];
    expect(source).toBe(second);
    expect(new TextDecoder().decode(await loadFromFile(source))).toBe("%PDF-selected-profile");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renders pages after ResizeObserver measures width and supports pagination, zoom, and error fallbacks", () => {
    mockMode.loadPages = 3;
    const file = new Blob(["%PDF-1.7"], { type: "application/pdf" });
    const { unmount } = render(<DraftPdfPages file={file} />);

    act(() => {
      resizeCb?.([{ contentRect: { width: 800 } }]);
    });

    expect(screen.getByTestId("draft-pdf-pagination")).toHaveTextContent("Page 1 of 3");
    const region = screen.getByRole("region", { name: "PDF page canvas" });
    expect(region).toHaveAttribute("data-rendered-page", "1");
    expect(region).toHaveAttribute("data-text-page", "1");

    fireEvent.click(screen.getByRole("button", { name: "Next PDF page" }));
    expect(screen.getByTestId("draft-pdf-pagination")).toHaveTextContent("Page 2 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Previous PDF page" }));
    expect(screen.getByTestId("draft-pdf-pagination")).toHaveTextContent("Page 1 of 3");

    fireEvent.click(screen.getByRole("button", { name: "Zoom in PDF" }));
    expect(screen.getByText("125%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out PDF" }));
    expect(screen.getByText("100%")).toBeInTheDocument();
    unmount();

    mockMode.loadPages = 2;
    mockMode.renderError = true;
    const renderErrView = render(<DraftPdfPages file={file} />);
    act(() => {
      resizeCb?.([{ contentRect: { width: 600 } }]);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/PDF pages could not be displayed/i);
    renderErrView.unmount();

    mockMode.renderError = false;
    mockMode.loadError = true;
    render(<DraftPdfPages file={file} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/PDF pages could not be displayed/i);
  });
});
