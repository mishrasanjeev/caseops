import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchWorkspaceMock,
  updateProfileMock,
  fetchDetailMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  fetchWorkspaceMock: vi.fn(),
  updateProfileMock: vi.fn(),
  fetchDetailMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createOutsideCounselProfile: vi.fn(),
  fetchOutsideCounselWorkspace: fetchWorkspaceMock,
  updateOutsideCounselProfile: updateProfileMock,
}));

vi.mock("@/lib/api/outside-counsel-workflow", () => ({
  fetchOutsideCounselProfileDetail: fetchDetailMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import OutsideCounselPage from "@/app/app/outside-counsel/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const BASE_WORKSPACE = {
  summary: {
    company_id: "co1",
    currency: "INR",
    currency_codes: ["INR"],
    currency_count: 1,
    multi_currency: false,
    total_counsel_count: 2,
    profile_count: 2,
    active_counsel_count: 1,
    inactive_counsel_count: 1,
    preferred_panel_count: 0,
    active_assignment_count: 1,
    active_task_count: 3,
    submitted_for_review_count: 1,
    completed_task_count: 2,
    overdue_task_count: 1,
    total_agreed_minor: 500000,
    total_budget_minor: 500000,
    total_spend_minor: 2000000,
    pending_claims_minor: 500000,
    approved_spend_minor: 2000000,
    total_paid_minor: 1200000,
    total_pending_minor: 800000,
    outstanding_minor: 800000,
    disputed_spend_minor: 0,
    pending_invoice_count: 1,
    overdue_invoice_count: 0,
    collected_invoice_minor: 1200000,
    outstanding_invoice_minor: 800000,
    profitability_signal_minor: -800000,
    payment_status_counts: {},
  },
  profiles: [
    {
      id: "c-active",
      company_id: "co1",
      name: "Mehta Chambers",
      primary_contact_name: "Arjun Mehta",
      primary_contact_email: "arjun@mehta.in",
      primary_contact_phone: "+91 98765 43210",
      firm_city: "New Delhi",
      jurisdictions: ["Delhi High Court"],
      practice_areas: ["Arbitration"],
      panel_status: "active",
      internal_notes: "Strong arbitration team.",
      total_matters_count: 2,
      active_matters_count: 1,
      total_spend_minor: 2000000,
      approved_spend_minor: 2000000,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
    {
      id: "c-archived",
      company_id: "co1",
      name: "Old Archived LLP",
      primary_contact_name: "Ritu Sen",
      primary_contact_email: "ritu@oldllp.in",
      primary_contact_phone: null,
      firm_city: "Kolkata",
      jurisdictions: ["Calcutta High Court"],
      practice_areas: ["Civil"],
      panel_status: "inactive",
      internal_notes: null,
      total_matters_count: 1,
      active_matters_count: 0,
      total_spend_minor: 100000,
      approved_spend_minor: 100000,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-15T00:00:00Z",
    },
  ],
  assignments: [],
  spend_records: [],
  matter_summaries: [],
};

describe("OutsideCounselPage (BUG-064, BUG-065, BUG-068, OC Enhancement §9–§10)", () => {
  beforeEach(() => {
    fetchWorkspaceMock.mockReset();
    updateProfileMock.mockReset();
    fetchDetailMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
    fetchWorkspaceMock.mockResolvedValue(BASE_WORKSPACE);
    updateProfileMock.mockResolvedValue({ id: "c-active" });
    fetchDetailMock.mockResolvedValue({
      profile: BASE_WORKSPACE.profiles[0],
      assignments: [],
      spend_records: [],
      tasks: [],
      invoices: [],
    });
  });

  it("BUG-064 & §9-10 displays Active counsel count, task/invoice KPIs, and shows only active counsel on Active tab", async () => {
    render(withClient(<OutsideCounselPage />));

    expect(await screen.findByText("Mehta Chambers")).toBeInTheDocument();
    expect(screen.queryByText("Old Archived LLP")).not.toBeInTheDocument();

    expect(screen.getByText("Active counsel")).toBeInTheDocument();
    expect(screen.getByTestId("kpi-active-counsel")).toHaveTextContent("1");
    expect(screen.getByTestId("kpi-active-tasks")).toHaveTextContent("3");
    expect(screen.getByText(/1 awaiting review/)).toBeInTheDocument();
    expect(screen.getByTestId("kpi-pending-claims")).toHaveTextContent("₹5,000");
    expect(screen.getByTestId("kpi-approved-spend")).toHaveTextContent("₹20,000");
    expect(screen.getByTestId("kpi-paid-outstanding")).toHaveTextContent("₹12,000 / ₹8,000");
  });

  it("BUG-068 moves active counsel to Archive after ConfirmDialog and reactivates from Archive tab", async () => {
    const user = userEvent.setup();
    render(withClient(<OutsideCounselPage />));

    await screen.findByText("Mehta Chambers");
    await user.click(screen.getByTestId("counsel-archive-c-active"));
    expect(screen.getByTestId("counsel-archive-confirm-dialog")).toBeInTheDocument();
    expect(updateProfileMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Move to Archive" }));
    await waitFor(() =>
      expect(updateProfileMock).toHaveBeenCalledWith({
        counselId: "c-active",
        patch: { panelStatus: "inactive" },
      }),
    );

    // Switch to Archive tab and reactivate the archived counsel
    await user.click(screen.getByTestId("oc-tab-archive"));
    expect(await screen.findByText("Old Archived LLP")).toBeInTheDocument();
    expect(screen.queryByText("Mehta Chambers")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("counsel-reactivate-c-archived"));
    await waitFor(() =>
      expect(updateProfileMock).toHaveBeenCalledWith({
        counselId: "c-archived",
        patch: { panelStatus: "active" },
      }),
    );
  });

  it("BUG-065 opens profile detail dialog and launches in-place Edit dialog", async () => {
    const user = userEvent.setup();
    render(withClient(<OutsideCounselPage />));

    await user.click(await screen.findByTestId("counsel-open-c-active"));
    expect(await screen.findByTestId("oc-profile-detail-dialog")).toBeInTheDocument();
    expect(await screen.findByText("arjun@mehta.in")).toBeInTheDocument();

    await user.click(screen.getByTestId("oc-detail-edit-button"));
    expect(await screen.findByTestId("edit-counsel-dialog")).toBeInTheDocument();
  });
});
