import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { searchMock, exportCsvMock, importMock, capabilityMock } = vi.hoisted(() => ({
  searchMock: vi.fn(),
  exportCsvMock: vi.fn(),
  importMock: vi.fn(),
  capabilityMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilityMock(cap),
}));

vi.mock("@/lib/api/company-litigation-search", () => ({
  searchCompanyLitigation: (...args: unknown[]) => searchMock(...args),
  exportCompanyLitigationCsv: (...args: unknown[]) => exportCsvMock(...args),
}));

vi.mock("@/lib/api/dec22-enhancements", () => ({
  importExternalCaseToWorkspace: (...args: unknown[]) => importMock(...args),
}));

import CompanyLitigationSearchPage from "@/app/app/litigation-search/page";
import type { CompanyLitigationSearchResponse } from "@/lib/api/company-litigation-search";

function makeResponse(
  overrides: Partial<CompanyLitigationSearchResponse> = {},
): CompanyLitigationSearchResponse {
  return {
    company_name: "Reliance Industries",
    searched_variants: ["Reliance Industries", "Reliance Industries Limited"],
    page: 1,
    page_size: 25,
    total_pages: 4,
    has_next_page: true,
    summary: {
      total_records_returned: 1,
      total_filtered_records: 1,
      live_ecourts_total_hits: 95,
      live_ecourts_has_next_page: true,
      live_ecourts_served_from_cache: false,
      live_ecourts_status: "live",
      live_ecourts_message: "Live eCourts returned 25 records on page 1 (95 total court hits).",
      filed_against_count: 1,
      filed_by_count: 0,
      both_roles_count: 0,
      mentioned_count: 0,
      pending_count: 1,
      disposed_count: 0,
      workspace_tracked_count: 0,
      source_counts: { live_ecourts: 1 },
    },
    facets: {
      by_forum: [{ key: "high_court", label: "High Court", count: 1 }],
      by_status: [{ key: "pending", label: "Pending / Active", count: 1 }],
      by_party_role: [{ key: "filed_against", label: "Filed Against (Respondent)", count: 1 }],
      by_state: [{ key: "Maharashtra", label: "Maharashtra", count: 1 }],
      by_court: [{ key: "High Court of Bombay", label: "High Court of Bombay", count: 1 }],
      by_year: [{ key: "2024", label: "2024", count: 1 }],
    },
    results: [
      {
        record_id: "rec-001",
        sources: ["live_ecourts"],
        primary_source: "live_ecourts",
        case_title: "Supplier Corp vs Reliance Industries Limited",
        cnr_number: "MHHC010012342024",
        case_number: "COMS/1234/2024",
        case_type: "COMS",
        court_name: "High Court of Bombay",
        court_code: "MHHC01",
        state: "Maharashtra",
        forum_level: "high_court",
        party_role: "filed_against",
        matched_variants: ["Reliance Industries Limited"],
        petitioners: ["Supplier Corp"],
        respondents: ["Reliance Industries Limited"],
        status_bucket: "pending",
        current_status: "PENDING",
        current_stage: "Final Hearing",
        filing_date: "2024-04-10",
        decision_date: null,
        next_hearing_on: "2027-01-22",
        case_year: 2024,
        judge_name: "Justice R. Kulkarni",
        advocates: ["Adv. A. Mehta"],
        acts: ["Commercial Courts Act"],
        outcome_label: null,
        workspace_matter_id: null,
        workspace_matter_code: null,
        tracked_case_id: null,
        authority_document_id: null,
        source_label: "Live eCourts",
        source_url: null,
      },
    ],
    generated_at: "2026-12-25T09:00:00Z",
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CompanyLitigationSearchPage />
    </QueryClientProvider>,
  );
}

describe("CompanyLitigationSearchPage", () => {
  beforeEach(() => {
    searchMock.mockReset();
    exportCsvMock.mockReset();
    importMock.mockReset();
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(true);
  });

  it("validates empty query and renders role-classified results, pagination, CSV export, and workspace import", async () => {
    searchMock.mockResolvedValue(makeResponse());
    exportCsvMock.mockResolvedValue(undefined);
    importMock.mockResolvedValue({
      outcome: "imported",
      matter_id: "matter-123",
      matter_code: "MAT-2026-99",
      matter_title: "Supplier Corp vs Reliance Industries Limited",
      tracked_case_id: null,
      bookmark_id: null,
      practice_area: "Commercial Litigation",
      practice_area_is_caseops_classification: true,
      message: "Added to workspace as MAT-2026-99.",
    });

    renderPage();

    fireEvent.click(screen.getByTestId("litigation-search-submit"));
    expect(screen.getByTestId("litigation-validation-error")).toHaveTextContent(
      "Enter a company or litigant name",
    );
    expect(searchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("litigation-company-input"), {
      target: { value: "Reliance Industries" },
    });
    fireEvent.click(screen.getByTestId("litigation-search-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("litigation-results-list")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Supplier Corp vs Reliance Industries Limited"),
    ).toBeInTheDocument();
    expect(screen.getByText("95 live court hits")).toBeInTheDocument();

    // Switch role tab to filed_against triggers filtered API request.
    fireEvent.click(screen.getByTestId("litigation-role-tab-filed_against"));
    await waitFor(() => {
      expect(searchMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          company_name: "Reliance Industries",
          party_role: "filed_against",
          page: 1,
        }),
      );
    });

    // Next page advances pagination.
    fireEvent.click(screen.getByTestId("litigation-page-next"));
    await waitFor(() => {
      expect(searchMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
      );
    });

    // 1-click Add to workspace imports case and switches button to Open MAT-2026-99.
    fireEvent.click(screen.getByTestId("litigation-import-rec-001"));
    await waitFor(() => {
      expect(importMock).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("Open MAT-2026-99")).toBeInTheDocument();

    // Export CSV calls exportCompanyLitigationCsv.
    fireEvent.click(screen.getByTestId("litigation-export-csv"));
    await waitFor(() => {
      expect(exportCsvMock).toHaveBeenCalledTimes(1);
    });
  });
});
