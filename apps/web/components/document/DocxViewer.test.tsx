import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { renderAsyncMock } = vi.hoisted(() => ({
  renderAsyncMock: vi.fn(),
}));

vi.mock("docx-preview", () => ({
  renderAsync: renderAsyncMock,
}));

import { DocxViewer } from "./DocxViewer";

function attachMockFrameDocument(
  iframe: HTMLIFrameElement,
  options: { width?: number; includeContainers?: boolean } = {},
) {
  const doc = document.implementation.createHTMLDocument("docx");
  if (options.includeContainers !== false) {
    const styles = doc.createElement("div");
    styles.id = "styles";
    const pages = doc.createElement("div");
    pages.id = "pages";
    doc.body.appendChild(styles);
    doc.body.appendChild(pages);
  }
  Object.defineProperty(doc.documentElement, "clientWidth", {
    configurable: true,
    value: options.width ?? 1024,
  });
  Object.defineProperty(iframe, "contentDocument", {
    configurable: true,
    value: doc,
  });
  return doc;
}

describe("DocxViewer", () => {
  beforeEach(() => {
    renderAsyncMock.mockReset();
  });

  it("renders DOCX into sandboxed iframe, strips anchor href/target, and adjusts zoom controls", async () => {
    renderAsyncMock.mockImplementation(async (_blob: Blob, body: HTMLElement) => {
      body.innerHTML = '<section class="docx"><a href="https://evil.example" target="_blank">Link</a></section>';
    });

    const blob = new Blob(["docx-bytes"], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    render(<DocxViewer blob={blob} filename="petition.docx" />);

    expect(screen.getByRole("status")).toHaveTextContent("Rendering document");
    const iframe = screen.getByTestId("docx-preview-frame") as HTMLIFrameElement;
    const frameDoc = attachMockFrameDocument(iframe, { width: 1024 });

    fireEvent.load(iframe);

    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    const anchor = frameDoc.querySelector("a")!;
    expect(anchor.getAttribute("href")).toBeNull();
    expect(anchor.getAttribute("target")).toBeNull();
    expect(anchor.tabIndex).toBe(-1);

    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });

    fireEvent.click(zoomIn);
    expect(screen.getByText("115%")).toBeInTheDocument();
    expect(frameDoc.getElementById("pages")!.style.zoom).toBe("1.15");

    fireEvent.click(zoomOut);
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("starts at 65% zoom on narrow viewports and surfaces error states when containers are missing or rendering fails", async () => {
    renderAsyncMock.mockRejectedValueOnce(new Error("Corrupt OOXML"));
    const blob = new Blob(["bad"]);
    const { rerender } = render(<DocxViewer blob={blob} filename="bad.docx" />);

    const iframe = screen.getByTestId("docx-preview-frame") as HTMLIFrameElement;
    attachMockFrameDocument(iframe, { width: 420 });
    fireEvent.load(iframe);

    expect(await screen.findByText(/could not be rendered safely/i)).toBeInTheDocument();
    expect(screen.getByText("65%")).toBeInTheDocument();

    attachMockFrameDocument(iframe, { width: 900, includeContainers: false });
    rerender(<DocxViewer blob={new Blob(["second"])} filename="second.docx" />);
    expect(await screen.findByText(/could not be rendered safely/i)).toBeInTheDocument();
  });
});
