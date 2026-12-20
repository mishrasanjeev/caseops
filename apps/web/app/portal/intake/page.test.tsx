import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ZeroSeatBusinessIntakeResponse } from "@/lib/api/enterprise-spaces";

const { submitZeroSeatBusinessIntakeMock } = vi.hoisted(() => ({
  submitZeroSeatBusinessIntakeMock: vi.fn(),
}));

vi.mock("@/lib/api/enterprise-spaces", async (load) => ({
  ...(await load<typeof import("@/lib/api/enterprise-spaces")>()),
  submitZeroSeatBusinessIntake: submitZeroSeatBusinessIntakeMock,
}));

import ZeroSeatBusinessIntakePortalPage from "@/app/portal/intake/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ZeroSeatBusinessIntakePortalPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("submits a zero-seat business intake request and displays instant tracking reference & pre-conflict summary", async () => {
    const sampleReceipt: ZeroSeatBusinessIntakeResponse = {
      intake_request_id: "req-1234",
      tracking_reference: "INT-20261217-REQ123",
      company_slug: "aster-legal",
      company_name: "Aster Legal LLP",
      title: "Master Cloud MSA Review with Zenith FinTech",
      category: "contract_review",
      assigned_priority: "high",
      recommended_practice_area: "Commercial & Contracts",
      target_sla_hours: 24,
      conflict_precheck_status: "potential_match_flagged_for_legal",
      conflict_precheck_summary:
        "Automated pre-check flagged 1 existing party reference(s) for confidential review by the Legal Conflicts Desk.",
      seat_consumed: false,
      submitted_at: "2026-12-17T10:30:00Z",
    };
    submitZeroSeatBusinessIntakeMock.mockResolvedValueOnce(sampleReceipt);

    render(withClient(<ZeroSeatBusinessIntakePortalPage />));

    fireEvent.change(screen.getByTestId("intake-company-slug"), {
      target: { value: "aster-legal" },
    });
    fireEvent.change(screen.getByTestId("intake-business-unit"), {
      target: { value: "Enterprise Sales India" },
    });
    fireEvent.change(screen.getByTestId("intake-requester-name"), {
      target: { value: "Rohan Mehta" },
    });
    fireEvent.change(screen.getByTestId("intake-requester-email"), {
      target: { value: "rohan.mehta@asterlegal.in" },
    });
    fireEvent.change(screen.getByTestId("intake-category"), {
      target: { value: "contract_review" },
    });
    fireEvent.change(screen.getByTestId("intake-urgency"), {
      target: { value: "high" },
    });
    fireEvent.change(screen.getByTestId("intake-title"), {
      target: { value: "Master Cloud MSA Review with Zenith FinTech" },
    });
    fireEvent.change(screen.getByTestId("intake-counterparty"), {
      target: { value: "Zenith FinTech Pvt Ltd" },
    });
    fireEvent.change(screen.getByTestId("intake-description"), {
      target: {
        value:
          "Urgent FY26 enterprise cloud agreement requiring liability cap and DPDP addendum review.",
      },
    });

    const desiredByInput = screen.getByLabelText("Target completion date");
    expect(desiredByInput).toHaveAttribute("data-date-input", "date");

    fireEvent.click(screen.getByTestId("intake-submit-button"));

    await waitFor(() => {
      expect(screen.getByTestId("intake-triage-receipt")).toBeInTheDocument();
    });

    expect(submitZeroSeatBusinessIntakeMock).toHaveBeenCalledWith(
      "aster-legal",
      expect.objectContaining({
        requester_email: "rohan.mehta@asterlegal.in",
        business_unit: "Enterprise Sales India",
        counterparty_name: "Zenith FinTech Pvt Ltd",
        urgency: "high",
      }),
    );

    expect(screen.getByTestId("intake-tracking-reference")).toHaveTextContent(
      "INT-20261217-REQ123",
    );
    expect(screen.getByText("Commercial & Contracts")).toBeInTheDocument();
    expect(screen.getByText("Zero lawyer seats consumed")).toBeInTheDocument();
    expect(screen.getByTestId("intake-conflict-summary")).toHaveTextContent(
      "Party screening queued for confidential review by the Legal Conflicts Desk.",
    );
    expect(
      screen.getByTestId("intake-conflict-summary").textContent,
    ).not.toContain("flagged 1 existing party");
  });

  it("persists ?token= in sessionStorage across reloads and includes attached document metadata on submission", async () => {
    window.sessionStorage.clear();
    window.history.replaceState(
      {},
      "",
      "/portal/intake?workspace=aster-legal&token=tok-hmac-999",
    );
    submitZeroSeatBusinessIntakeMock.mockResolvedValueOnce({
      intake_request_id: "req-5678",
      tracking_reference: "INT-20261220-REQ567",
      company_slug: "aster-legal",
      company_name: "Aster Legal LLP",
      title: "Vendor DPA Review",
      category: "vendor_onboarding",
      assigned_priority: "medium",
      recommended_practice_area: "Technology & Privacy",
      target_sla_hours: 48,
      conflict_precheck_status: "pending_legal_review",
      conflict_precheck_summary: "Queued.",
      seat_consumed: false,
      submitted_at: "2026-12-20T09:00:00Z",
    });

    const first = render(withClient(<ZeroSeatBusinessIntakePortalPage />));
    await waitFor(() => {
      expect(window.location.search).toBe("?workspace=aster-legal");
    });
    expect(
      window.sessionStorage.getItem("caseops.portal.intake.token"),
    ).toBe("tok-hmac-999");
    first.unmount();

    // Simulate reload after ?token= was scrubbed from the URL bar
    render(withClient(<ZeroSeatBusinessIntakePortalPage />));

    fireEvent.change(screen.getByTestId("intake-business-unit"), {
      target: { value: "Procurement" },
    });
    fireEvent.change(screen.getByTestId("intake-requester-name"), {
      target: { value: "Neha Rao" },
    });
    fireEvent.change(screen.getByTestId("intake-requester-email"), {
      target: { value: "neha.rao@asterlegal.in" },
    });
    fireEvent.change(screen.getByTestId("intake-title"), {
      target: { value: "Vendor DPA Review" },
    });
    fireEvent.change(screen.getByTestId("intake-description"), {
      target: {
        value: "Please review vendor data processing addendum under DPDP Act.",
      },
    });

    const samplePdf = new File(["%PDF-1.4 sample"], "Vendor_DPA_v2.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByTestId("intake-attachment-input"), {
      target: { files: [samplePdf] },
    });
    await waitFor(() => {
      expect(screen.getByTestId("intake-attached-file")).toHaveTextContent(
        "Vendor_DPA_v2.pdf",
      );
    });

    fireEvent.click(screen.getByTestId("intake-submit-button"));

    await waitFor(() => {
      expect(submitZeroSeatBusinessIntakeMock).toHaveBeenCalledWith(
        "aster-legal",
        expect.objectContaining({
          intake_token: "tok-hmac-999",
          description: expect.stringContaining(
            "[Attached document: Vendor_DPA_v2.pdf",
          ),
        }),
      );
    });
  });
});
