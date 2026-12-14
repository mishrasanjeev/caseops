import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createInvoiceMock, toastSuccess, toastError } = vi.hoisted(() => ({
  createInvoiceMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createMatterInvoice: createInvoiceMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

import { NewInvoiceDialog } from "@/components/app/NewInvoiceDialog";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("NewInvoiceDialog", () => {
  beforeEach(() => {
    createInvoiceMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it("rejects a malformed invoice number and does not call the API", async () => {
    const user = userEvent.setup();
    render(withClient(<NewInvoiceDialog matterId="m1" />));
    await user.click(screen.getByTestId("new-invoice-trigger"));
    const number = await screen.findByLabelText(/Invoice number/i);
    await user.clear(number);
    await user.type(number, "INV 2026 WITH SPACES!");
    await user.click(screen.getByTestId("new-invoice-submit"));
    expect(
      await screen.findByText(/Letters, digits, hyphen/i),
    ).toBeInTheDocument();
    expect(createInvoiceMock).not.toHaveBeenCalled();
  });

  it("refuses a due date earlier than the issue date inline, as the API does", async () => {
    const user = userEvent.setup();
    render(withClient(<NewInvoiceDialog matterId="m1" />));
    await user.click(screen.getByTestId("new-invoice-trigger"));
    const issued = await screen.findByLabelText(/Invoice date/i);
    await user.clear(issued);
    await user.type(issued, "2026-11-20");
    await user.type(screen.getByLabelText(/Due on/i), "2026-11-19");
    await user.click(screen.getByTestId("new-invoice-submit"));
    expect(
      await screen.findByText("Due date cannot be earlier than the issue date."),
    ).toBeInTheDocument();
    expect(createInvoiceMock).not.toHaveBeenCalled();
  });

  it("disables submit when no billable source is selected (Ram-BUG-008)", async () => {
    // The user opens the dialog, clears manual items, and unchecks
    // "Include uninvoiced time entries". The Issue button must be
    // disabled and an inline note must explain why — instead of the
    // user discovering the rule only after a 400 toast.
    const user = userEvent.setup();
    render(withClient(<NewInvoiceDialog matterId="m1" />));
    await user.click(screen.getByTestId("new-invoice-trigger"));
    await user.clear(screen.getByLabelText(/Invoice number/i));
    await user.type(screen.getByLabelText(/Invoice number/i), "INV-2026-9999");

    const includeCheckbox = screen.getByLabelText(
      /Include uninvoiced billable time/i,
    );
    await user.click(includeCheckbox); // toggles from default-true to false

    const submit = screen.getByTestId("new-invoice-submit");
    expect(submit).toBeDisabled();
    expect(
      screen.getByText(/at least one manual line item/i),
    ).toBeInTheDocument();
    expect(createInvoiceMock).not.toHaveBeenCalled();
  });

  it("submits with the expected shape and converts rupees to minor units", async () => {
    const user = userEvent.setup();
    createInvoiceMock.mockResolvedValue({ id: "i1" });

    render(withClient(<NewInvoiceDialog matterId="m1" />));
    await user.click(screen.getByTestId("new-invoice-trigger"));
    // BUG-016: the dialog creates a draft, so it must not be titled as issuing.
    expect(screen.getByRole("dialog", { name: "Create a draft invoice" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Invoice number/i));
    await user.type(screen.getByLabelText(/Invoice number/i), "INV-2026-0001");
    await user.type(screen.getByLabelText(/Client GSTIN/i), "07ABCDE1234F1Z5");
    await user.type(screen.getByLabelText(/Place of supply/i), "Delhi");
    await user.type(screen.getByLabelText(/SAC\/HSN/i), "9982");
    await user.type(screen.getByLabelText(/TDS deducted INR/i), "1000");
    await user.type(screen.getByLabelText(/Payment adjustment INR/i), "500");

    // Add one manual item
    await user.click(screen.getByTestId("new-invoice-add-item"));
    await user.type(screen.getByLabelText(/Line 1 description/i), "Court fees");
    await user.type(screen.getByLabelText(/Line 1 amount/i), "15000");

    expect(screen.getByTestId("new-invoice-submit")).toHaveTextContent("Create draft invoice");
    await user.click(screen.getByTestId("new-invoice-submit"));

    await waitFor(() => expect(createInvoiceMock).toHaveBeenCalledTimes(1));
    const call = createInvoiceMock.mock.calls[0][0];
    expect(call.matterId).toBe("m1");
    expect(call.invoiceNumber).toBe("INV-2026-0001");
    expect(call.clientGstin).toBe("07ABCDE1234F1Z5");
    expect(call.placeOfSupply).toBe("Delhi");
    expect(call.sacHsn).toBe("9982");
    expect(call.tdsDeductedMinor).toBe(100_000);
    expect(call.paymentAdjustmentMinor).toBe(50_000);
    expect(call.taxAmountMinor).toBeUndefined();
    expect(call.includeUninvoicedTimeEntries).toBe(true);
    expect(call.manualItems).toEqual([
      { description: "Court fees", amount_minor: 1_500_000 },
    ]);
    // BUG-016: the dialog creates a draft, so neither the button nor the toast
    // may say the invoice was issued.
    expect(call.status).toBeUndefined();
    expect(toastSuccess).toHaveBeenCalledWith("Draft invoice created");
  });

  it("BUG-007: blocks invalid GSTIN, numeric client billing name, and symbol manual item inline", async () => {
    const user = userEvent.setup();
    render(withClient(<NewInvoiceDialog matterId="m1" />));
    await user.click(screen.getByTestId("new-invoice-trigger"));
    await user.type(screen.getByLabelText(/Client billing name/i), "123456");
    await user.type(screen.getByLabelText(/Client GSTIN/i), "90ABCDE1234F1Z5");
    await user.type(screen.getByLabelText(/Place of supply/i), "Delhi@@");
    await user.click(screen.getByTestId("new-invoice-add-item"));
    await user.type(screen.getByLabelText(/Line 1 description/i), "@@@@");
    await user.type(screen.getByLabelText(/Line 1 amount/i), "500");

    await user.click(screen.getByTestId("new-invoice-submit"));

    expect(await screen.findByText(/Client billing name must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/GSTIN must be 15 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/Place of supply contains unsupported/i)).toBeInTheDocument();
    expect(screen.getByText(/Line item description must contain letters/i)).toBeInTheDocument();
    expect(createInvoiceMock).not.toHaveBeenCalled();
  });
});
