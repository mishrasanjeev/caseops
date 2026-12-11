import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  useMatterWorkspaceMock,
  useCapabilityMock,
  fetchInvoicesExtMock,
  updateDraftMock,
  issueOcMock,
  rejectInvoiceMock,
  voidOcMock,
  recordPaymentMock,
  reviseInvoiceMock,
} = vi.hoisted(() => ({
  useMatterWorkspaceMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  fetchInvoicesExtMock: vi.fn(),
  updateDraftMock: vi.fn(),
  issueOcMock: vi.fn(),
  rejectInvoiceMock: vi.fn(),
  voidOcMock: vi.fn(),
  recordPaymentMock: vi.fn(),
  reviseInvoiceMock: vi.fn(),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: useMatterWorkspaceMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

vi.mock("@/lib/api/endpoints", () => ({
  createInvoicePaymentLink: vi.fn(),
  downloadMatterInvoicePdf: vi.fn(),
  fetchPaymentConfig: vi.fn().mockResolvedValue({ pine_labs_configured: false }),
  issueMatterInvoiceDraft: vi.fn(),
  matterInvoicePdfPath: (m: string, i: string) => `/api/matters/${m}/invoices/${i}/download`,
  syncInvoicePaymentLink: vi.fn(),
  voidMatterInvoiceDraft: vi.fn(),
}));

vi.mock("@/lib/api/outside-counsel-workflow", () => ({
  fetchMatterInvoicesExtended: fetchInvoicesExtMock,
  updateMatterDraftInvoice: updateDraftMock,
  issueOcOrDraftInvoice: issueOcMock,
  rejectMatterInvoice: rejectInvoiceMock,
  voidOcMatterInvoice: voidOcMock,
  recordMatterInvoicePayment: recordPaymentMock,
  reviseMatterInvoice: reviseInvoiceMock,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m-1" }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/components/document/PdfPreviewDialog", () => ({
  PdfPreviewDialog: () => null,
}));

import MatterBillingPage from "@/app/app/matters/[id]/billing/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("MatterBillingPage workflows (BUG-045, BUG-067, OC Enhancement §10–§11)", () => {
  beforeEach(() => {
    useMatterWorkspaceMock.mockReset();
    useCapabilityMock.mockReset();
    fetchInvoicesExtMock.mockReset();
    updateDraftMock.mockReset();
    issueOcMock.mockReset();
    rejectInvoiceMock.mockReset();
    voidOcMock.mockReset();
    recordPaymentMock.mockReset();
    reviseInvoiceMock.mockReset();

    useCapabilityMock.mockReturnValue(true);
    fetchInvoicesExtMock.mockResolvedValue({ invoices: [] });
  });

  it("BUG-045 lets a user edit a draft invoice and hides Edit draft on issued invoices", async () => {
    const user = userEvent.setup();
    updateDraftMock.mockResolvedValue({ id: "draft-1", invoice_number: "INV-001" });
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: { id: "m-1", title: "Test Matter", matter_code: "T-1" },
        invoices: [
          {
            id: "draft-1",
            invoice_number: "INV-001",
            status: "draft",
            issued_on: "2026-12-01",
            due_on: "2026-12-31",
            total_amount_minor: 100000,
            balance_due_minor: 100000,
            amount_received_minor: 0,
            currency: "INR",
            payment_attempts: [],
          },
          {
            id: "issued-1",
            invoice_number: "INV-002",
            status: "issued",
            issued_on: "2026-12-01",
            due_on: "2026-12-31",
            total_amount_minor: 2000000,
            balance_due_minor: 2000000,
            amount_received_minor: 0,
            currency: "INR",
            payment_attempts: [],
          },
        ],
        time_entries: [],
      },
    });

    render(withClient(<MatterBillingPage />));
    expect(screen.getByTestId("invoice-edit-draft-1")).toBeInTheDocument();
    expect(screen.queryByTestId("invoice-edit-issued-1")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("invoice-edit-draft-1"));
    expect(screen.getByTestId("edit-draft-invoice-dialog")).toBeInTheDocument();
    const desc = screen.getByTestId("edit-draft-line-desc-0");
    await user.clear(desc);
    await user.type(desc, "Updated drafting fee");
    await user.click(screen.getByTestId("edit-draft-save"));

    await waitFor(() => expect(updateDraftMock).toHaveBeenCalledTimes(1));
    expect(updateDraftMock.mock.calls[0][0]).toMatchObject({
      matterId: "m-1",
      invoiceId: "draft-1",
    });
  });

  it("BUG-067 supports Approve & Issue and confirmed Reject on needs_review OC invoices", async () => {
    const user = userEvent.setup();
    issueOcMock.mockResolvedValue({
      id: "oc-1",
      invoice_number: "OC-001",
      email_delivery: { attempted: true, delivered: true, recipient_email: "oc@firm.in", error: null },
    });
    rejectInvoiceMock.mockResolvedValue({ id: "oc-1", invoice_number: "OC-001" });

    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: { id: "m-1", title: "Test Matter", matter_code: "T-1" },
        invoices: [
          {
            id: "oc-1",
            invoice_number: "OC-001",
            status: "needs_review",
            issued_on: "2026-12-05",
            due_on: "2026-12-25",
            total_amount_minor: 2000000,
            balance_due_minor: 2000000,
            amount_received_minor: 0,
            currency: "INR",
            payment_attempts: [],
          },
        ],
        time_entries: [],
      },
    });

    render(withClient(<MatterBillingPage />));

    await user.click(screen.getByTestId("invoice-oc-issue-oc-1"));
    await waitFor(() =>
      expect(issueOcMock).toHaveBeenCalledWith({ matterId: "m-1", invoiceId: "oc-1" }),
    );

    await user.click(screen.getByTestId("invoice-oc-reject-oc-1"));
    expect(screen.getByTestId("invoice-oc-reject-dialog")).toBeInTheDocument();
    await user.type(screen.getByTestId("invoice-reject-reason-input"), "Incorrect fee");
    await user.click(screen.getByRole("button", { name: "Reject invoice" }));
    await waitFor(() =>
      expect(rejectInvoiceMock).toHaveBeenCalledWith({
        matterId: "m-1",
        invoiceId: "oc-1",
        rejectionReason: "Incorrect fee",
      }),
    );
  });

  it("§10 supports partial payment with overpayment guard and creating a revised invoice", async () => {
    const user = userEvent.setup();
    recordPaymentMock.mockResolvedValue({ id: "issued-1", invoice_number: "OC-002", status: "partially_paid" });
    reviseInvoiceMock.mockResolvedValue({ id: "rev-1", invoice_number: "OC-003-R1" });

    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: { id: "m-1", title: "Test Matter", matter_code: "T-1" },
        invoices: [
          {
            id: "issued-1",
            invoice_number: "OC-002",
            status: "issued",
            issued_on: "2026-12-05",
            due_on: "2026-12-25",
            total_amount_minor: 2000000,
            balance_due_minor: 2000000,
            amount_received_minor: 0,
            currency: "INR",
            payment_attempts: [],
          },
          {
            id: "rej-1",
            invoice_number: "OC-003",
            status: "rejected",
            issued_on: "2026-12-05",
            due_on: null,
            total_amount_minor: 1000000,
            balance_due_minor: 0,
            amount_received_minor: 0,
            currency: "INR",
            payment_attempts: [],
          },
        ],
        time_entries: [],
      },
    });

    render(withClient(<MatterBillingPage />));

    await user.click(screen.getByTestId("invoice-record-payment-issued-1"));
    const amountInput = screen.getByTestId("record-payment-amount");
    await user.clear(amountInput);
    await user.type(amountInput, "25000");
    expect(screen.getByTestId("record-payment-overpay-error")).toBeInTheDocument();
    expect(screen.getByTestId("record-payment-submit")).toBeDisabled();

    await user.clear(amountInput);
    await user.type(amountInput, "12000");
    await user.type(screen.getByTestId("record-payment-reference"), "UTR-12000");
    await user.click(screen.getByTestId("record-payment-submit"));
    await waitFor(() =>
      expect(recordPaymentMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: "m-1",
          invoiceId: "issued-1",
          amountMinor: 1200000,
          paymentMode: "NEFT",
          paymentReference: "UTR-12000",
        }),
      ),
    );

    await user.click(screen.getByTestId("invoice-revise-rej-1"));
    expect(screen.getByTestId("revise-invoice-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("revise-invoice-submit"));
    await waitFor(() => expect(reviseInvoiceMock).toHaveBeenCalledTimes(1));
  });
});
