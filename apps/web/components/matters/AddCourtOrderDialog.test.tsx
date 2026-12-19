import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createMatterCourtOrderMock,
  toastErrorMock,
  toastSuccessMock,
  uploadMatterAttachmentMock,
} = vi.hoisted(() => ({
  createMatterCourtOrderMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  uploadMatterAttachmentMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createMatterCourtOrder: createMatterCourtOrderMock,
  uploadMatterAttachment: uploadMatterAttachmentMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import { AddCourtOrderDialog } from "@/components/matters/AddCourtOrderDialog";

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function withClient(children: ReactNode, client = createTestClient()) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("AddCourtOrderDialog", () => {
  beforeEach(() => {
    createMatterCourtOrderMock.mockReset();
    uploadMatterAttachmentMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
  });

  it("validates fields and creates a manual_remarks court order without a file", async () => {
    const user = userEvent.setup();
    const client = createTestClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    createMatterCourtOrderMock.mockResolvedValue({ id: "ord-1" });

    render(withClient(<AddCourtOrderDialog matterId="m-42" />, client));

    await user.click(screen.getByTestId("add-court-order-open"));
    expect(screen.getByRole("dialog", { name: "Add a court order" })).toBeInTheDocument();
    expect(screen.getByTestId("add-court-order-submit")).toBeDisabled();

    // Exercise validation branches (short title/summary, punctuation-only judges, bad judge, bad bench, bad date)
    fireEvent.change(screen.getByTestId("add-court-order-date"), {
      target: { value: "30-02-2026" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-title"), {
      target: { value: "A" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-summary"), {
      target: { value: "B" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-bench"), {
      target: { value: "!" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-judges"), {
      target: { value: ",,," },
    });
    expect(screen.getByText(/Judge name must contain letters/i)).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("add-court-order-judges"), {
      target: { value: "Justice Rao, X" },
    });
    expect(document.getElementById("order_judges-error")).toBeTruthy();

    // Submitting while invalid must not invoke mutation
    fireEvent.submit(screen.getByTestId("add-court-order-form"));
    expect(createMatterCourtOrderMock).not.toHaveBeenCalled();

    // Fill valid values across all controls (DateInput accepts DD-MM-YYYY)
    fireEvent.change(screen.getByTestId("add-court-order-date"), {
      target: { value: "12-05-2026" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-kind"), {
      target: { value: "stay_order" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-title"), {
      target: { value: "  Stay continued on bail application  " },
    });
    fireEvent.change(screen.getByTestId("add-court-order-summary"), {
      target: { value: "  Interim stay extended until next date.  " },
    });
    fireEvent.change(screen.getByTestId("add-court-order-bench"), {
      target: { value: "  Division Bench  " },
    });
    fireEvent.change(screen.getByTestId("add-court-order-judges"), {
      target: { value: "Justice Rao, Justice Mehta" },
    });
    await user.click(screen.getByTestId("add-court-order-interim"));
    fireEvent.change(screen.getByTestId("add-court-order-stay"), {
      target: { value: "continued" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-stay-until"), {
      target: { value: "15-06-2026" },
    });

    const submitBtn = screen.getByTestId("add-court-order-submit");
    expect(submitBtn).toBeEnabled();
    await user.click(submitBtn);

    await waitFor(() => {
      expect(createMatterCourtOrderMock).toHaveBeenCalledWith({
        matterId: "m-42",
        order_date: "2026-05-12",
        title: "Stay continued on bail application",
        summary: "Interim stay extended until next date.",
        source: "manual_remarks",
        order_kind: "stay_order",
        is_interim_order: true,
        stay_status: "continued",
        stay_effective_until: "2026-06-15",
        bench_name: "Division Bench",
        judge_names: ["Justice Rao", "Justice Mehta"],
        order_attachment_id: null,
      });
    });
    expect(uploadMatterAttachmentMock).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["matters", "m-42", "workspace"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["matters", "m-42", "compliance"] });
    expect(toastSuccessMock).toHaveBeenCalledWith("Court order added.");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("uploads an attached PDF first and submits manual_upload with attachment id", async () => {
    const user = userEvent.setup();
    let resolveUpload!: (v: { id: string }) => void;
    uploadMatterAttachmentMock.mockImplementation(
      () => new Promise((resolve) => { resolveUpload = resolve; }),
    );
    createMatterCourtOrderMock.mockResolvedValue({ id: "ord-2" });

    render(
      withClient(
        <AddCourtOrderDialog
          matterId="m-99"
          triggerLabel="Record order"
          triggerSize="md"
          triggerVariant="outline"
        />,
      ),
    );

    await user.click(screen.getByRole("button", { name: "Record order" }));
    fireEvent.change(screen.getByTestId("add-court-order-date"), {
      target: { value: "20-05-2026" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-title"), {
      target: { value: "Daily order" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-summary"), {
      target: { value: "Listed for final disposal." },
    });

    const pdf = new File(["%PDF-1.4"], "order.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("add-court-order-file"), {
      target: { files: [pdf] },
    });

    await user.click(screen.getByTestId("add-court-order-submit"));
    await waitFor(() => {
      expect(screen.getByText(/Adding…/)).toBeInTheDocument();
    });

    resolveUpload({ id: "att-77" });

    await waitFor(() => {
      expect(uploadMatterAttachmentMock).toHaveBeenCalledWith({
        matterId: "m-99",
        file: pdf,
        documentType: "order_judgment",
      });
      expect(createMatterCourtOrderMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: "m-99",
          source: "manual_upload",
          order_kind: null,
          is_interim_order: false,
          stay_status: null,
          stay_effective_until: null,
          bench_name: null,
          judge_names: null,
          order_attachment_id: "att-77",
        }),
      );
    });
  });

  it("shows error toast on failure and supports Cancel closing the dialog", async () => {
    const user = userEvent.setup();
    createMatterCourtOrderMock.mockRejectedValue(new Error("Upload failed"));

    render(withClient(<AddCourtOrderDialog matterId="m-1" />));
    await user.click(screen.getByTestId("add-court-order-open"));

    fireEvent.change(screen.getByTestId("add-court-order-date"), {
      target: { value: "22-05-2026" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-title"), {
      target: { value: "Adjournment order" },
    });
    fireEvent.change(screen.getByTestId("add-court-order-summary"), {
      target: { value: "Matter adjourned by two weeks." },
    });

    // Clearing file input sets file back to null safely
    fireEvent.change(screen.getByTestId("add-court-order-file"), {
      target: { files: [] },
    });

    await user.click(screen.getByTestId("add-court-order-submit"));
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
