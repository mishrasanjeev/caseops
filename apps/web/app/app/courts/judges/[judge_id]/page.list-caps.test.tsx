import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const { fetchJudgeProfileMock } = vi.hoisted(() => ({ fetchJudgeProfileMock: vi.fn() }));

vi.mock("@/lib/api/endpoints", () => ({
  fetchJudgeProfile: fetchJudgeProfileMock,
  fetchJudgeAuthorities: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ judge_id: "judge-1" }) }));

import JudgeProfilePage from "@/app/app/courts/judges/[judge_id]/page";

const pad = (value: number) => String(value).padStart(2, "0");

// Cap (8) + 5 for both lists: each showed the first eight and said nothing.
const TRENDS = Array.from({ length: 13 }, (_, index) => ({
  year: 2000 + index,
  area: `Trend area ${pad(index + 1)}`,
  count: index + 1,
}));
const CASES = Array.from({ length: 13 }, (_, index) => ({
  id: `auth-${index + 1}`,
  title: `Judge case ${pad(index + 1)}`,
  court_name: "Supreme Court of India",
  bench_name: "Justice A. Rao",
  decision_date: "2026-01-01",
  case_reference: null,
  neutral_citation: null,
  source: "official",
  source_reference: null,
  source_action: {
    state: "unverified",
    label: "Open source",
    open_url: null,
    source_reference: null,
    reason: "Source host is not verified.",
    opens_new_tab: true,
    target_type: "authority_document",
    target_id: `auth-${index + 1}`,
  },
  practice_area: "Commercial / Arbitration",
  statutes_or_sections: [],
  summary_preview: null,
}));

const PROFILE = {
  judge: {
    id: "judge-1",
    court_id: "court-1",
    full_name: "Justice A. Rao",
    honorific: "Hon'ble",
    current_position: "Puisne Judge",
    is_active: true,
  },
  court: {
    id: "court-1",
    name: "Supreme Court of India",
    short_name: "SC",
    forum_level: "supreme_court",
    jurisdiction: "India",
    seat_city: "New Delhi",
    hc_catalog_key: null,
    is_active: true,
    created_at: "2026-01-01T00:00:00Z",
  },
  identity_source_action: {
    state: "unavailable",
    label: "Open source",
    open_url: null,
    source_reference: null,
    reason: "No source.",
    opens_new_tab: true,
    target_type: null,
    target_id: null,
  },
  aliases: [],
  portfolio_matter_count: 0,
  authority_document_count: 13,
  analytics_eligible_authority_count: 13,
  mapping_coverage_percent: 100,
  coverage_state: "mapped_results",
  coverage_disclaimer: "Coverage is limited to mapped source records.",
  recent_authorities: [],
  recent_authorities_has_more: false,
  recent_authorities_next_cursor: null,
  practice_areas: [],
  decision_volume: [],
  earliest_decision_date: "2000-01-01",
  latest_decision_date: "2026-01-01",
  structured_match_coverage_percent: 100,
  career: [],
  analytics: {
    disclaimer: "Descriptive historical context from indexed source records only; not legal advice.",
    sample_size: 13,
    analyzed_document_count: 13,
    sample_size_threshold: 5,
    sample_size_label: "descriptive",
    pattern_claims_suppressed: false,
    limitations: [],
    practice_area_counts: [],
    statute_counts: [],
    court_counts: [],
    practice_area_trends: TRENDS,
    case_list: CASES,
  },
};

function renderPage() {
  fetchJudgeProfileMock.mockResolvedValue(PROFILE);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <JudgeProfilePage />
    </QueryClientProvider>,
  );
}

describe("JudgeProfilePage list caps", () => {
  it("states the practice-area count and reaches every count", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText(/Trend area 01/)).toBeInTheDocument();
    const cap = screen.getByTestId("judge-practice-area-trends-cap");
    expect(within(cap).getByTestId("judge-practice-area-trends-cap-count")).toHaveTextContent(
      "Showing 8 of 13 counts.",
    );
    expect(screen.queryByText(/Trend area 09/)).not.toBeInTheDocument();

    await user.click(within(cap).getByRole("button", { name: "Show all 13" }));

    for (const point of TRENDS) expect(screen.getByText(new RegExp(point.area))).toBeInTheDocument();
  });

  it("states the case count and reaches every case the API returned", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Judge case 01")).toBeInTheDocument();
    const cap = screen.getByTestId("authority-case-list-cap");
    expect(within(cap).getByTestId("authority-case-list-cap-count")).toHaveTextContent(
      "Showing 8 of 13 cases.",
    );
    expect(screen.queryByText("Judge case 09")).not.toBeInTheDocument();

    await user.click(within(cap).getByRole("button", { name: "Show all 13" }));

    for (const item of CASES) expect(screen.getByText(item.title)).toBeInTheDocument();
  });
});
