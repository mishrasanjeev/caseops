import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { blobRequest } = vi.hoisted(() => ({ blobRequest: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiBlobDataRequest: blobRequest }));

// pdf.js cannot run in jsdom: the stub records the exact bytes it was given.
vi.mock("next/dynamic", () => ({
  default: () =>
    function PdfPagesStub(props: { file: Blob }) {
      return <div data-testid="pdf-pages-stub" data-size={String(props.file.size)} />;
    },
}));

import { PdfPreviewDialog } from "./PdfPreviewDialog";

function pdfResponse(name = "INV-0001.pdf") {
  return {
    blob: new Blob(["%PDF-1.7 invoice"], { type: "application/pdf" }),
    status: 200,
    headers: new Headers({
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${name}"`,
    }),
  };
}

describe("PdfPreviewDialog (Bug-005)", () => {
  const create = vi.fn((_blob: Blob) => "blob:invoice-preview");
  const revoke = vi.fn();
  let names: string[] = [];
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    blobRequest.mockReset();
    create.mockClear();
    revoke.mockClear();
    names = [];
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
  });
  afterEach(() => clickSpy.mockRestore());

  it("shows the server PDF and downloads exactly the bytes on screen, with the server's name", async () => {
    const user = userEvent.setup();
    blobRequest.mockResolvedValue(pdfResponse());
    render(
      <PdfPreviewDialog
        open
        onOpenChange={() => undefined}
        title="Invoice INV-0001"
        source="/api/matters/m-1/invoices/i-1/download"
        fallbackFileName="invoice.pdf"
      />,
    );
    expect(screen.getByRole("dialog", { name: "Invoice INV-0001" })).toBeVisible();
    expect(await screen.findByTestId("pdf-pages-stub")).toHaveAttribute("data-size", "16");
    expect(blobRequest).toHaveBeenCalledTimes(1);
    expect(blobRequest).toHaveBeenCalledWith(
      "/api/matters/m-1/invoices/i-1/download",
      expect.objectContaining({ headers: { Accept: "application/pdf" } }),
    );
    expect(screen.getByTestId("pdf-preview-dialog-file-name")).toHaveTextContent("INV-0001.pdf");

    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    // No second render or verification token: the previewed bytes are saved.
    expect(blobRequest).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(await (create.mock.calls[0][0] as Blob).text()).toBe("%PDF-1.7 invoice");
    expect(names).toEqual(["INV-0001.pdf"]);
  });

  it("refuses a non-PDF response and offers a retry", async () => {
    const user = userEvent.setup();
    blobRequest.mockResolvedValueOnce({
      blob: new Blob(["{}"], { type: "application/json" }),
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
    });
    blobRequest.mockResolvedValueOnce(pdfResponse());
    render(
      <PdfPreviewDialog
        open
        onOpenChange={() => undefined}
        title="Invoice INV-0002"
        source="/api/billing/invoices/i-2/download"
        fallbackFileName="invoice.pdf"
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/did not return a PDF/);
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByTestId("pdf-pages-stub")).toBeInTheDocument());
    expect(blobRequest).toHaveBeenCalledTimes(2);
  });

  it("fetches nothing while closed", () => {
    render(
      <PdfPreviewDialog
        open={false}
        onOpenChange={() => undefined}
        title="Invoice"
        source="/api/matters/m-1/invoices/i-1/download"
        fallbackFileName="invoice.pdf"
      />,
    );
    expect(blobRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
