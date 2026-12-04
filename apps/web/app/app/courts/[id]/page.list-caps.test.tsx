import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const { fetchCourtProfileMock } = vi.hoisted(() => ({ fetchCourtProfileMock: vi.fn() }));

vi.mock("@/lib/api/endpoints", () => ({ fetchCourtProfile: fetchCourtProfileMock }));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "court-1" }) }));

import CourtProfilePage from "@/app/app/courts/[id]/page";

// Cap (6) + 5: the court case list showed the first six and said nothing.
const CASES = Array.from({ length: 11 }, (_, index) => ({
  id: `auth-${index + 1}`,
  title: `Court case ${String(index + 1).padStart(2, "0")}`,
  court_name: "Delhi High Court",
  bench_name: "Justice A",
  decision_date: "2026-01-01",
  case_reference: null,
  neutral_citation: null,
  source: "official",
  source_reference: null,
  source_action: {
    state: "missing",
    label: "Open source",
    open_url: null,
    source_reference: null,
    reason: "No source reference is available for this record.",
    opens_new_tab: true,
    target_type: "authority_document",
    target_id: `auth-${index + 1}`,
  },
  practice_area: "Commercial / Arbitration",
  statutes_or_sections: [],
  summary_preview: null,
}));

describe("CourtProfilePage case list", () => {
  it("states the case count and reaches every case the API returned", async () => {
    fetchCourtProfileMock.mockResolvedValue({
      court: {
        id: "court-1",
        name: "Delhi High Court",
        short_name: "DHC",
        forum_level: "high_court",
        jurisdiction: "Delhi",
        seat_city: "New Delhi",
      },
      judges: [],
      portfolio_matter_count: 0,
      authority_document_count: 11,
      recent_authorities: [],
      analytics: {
        disclaimer: "Descriptive historical context from indexed source records only; not legal advice.",
        sample_size: 11,
        analyzed_document_count: 11,
        sample_size_threshold: 5,
        sample_size_label: "descriptive",
        pattern_claims_suppressed: false,
        limitations: [],
        practice_area_counts: [],
        statute_counts: [],
        court_counts: [],
        practice_area_trends: [],
        case_list: CASES,
      },
      benches: [],
    });
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <CourtProfilePage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Court case 01")).toBeInTheDocument();
    const cap = screen.getByTestId("authority-case-list-cap");
    expect(within(cap).getByTestId("authority-case-list-cap-count")).toHaveTextContent(
      "Showing 6 of 11 cases.",
    );
    expect(screen.queryByText("Court case 07")).not.toBeInTheDocument();

    await user.click(within(cap).getByRole("button", { name: "Show all 11" }));

    for (const item of CASES) expect(screen.getByText(item.title)).toBeInTheDocument();
  });
});
