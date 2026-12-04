/**
 * Aishwarya 2026-12-03 row 5, adjacent surface: the judge profile has the same
 * "Source-backed case list" and a mapped-authority list. A corpus-ingested case
 * (bare PDF file name) offered only a "blocked" badge there - the reader had
 * no way to open the judgment. Each case now opens the in-app viewer.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchJudgeProfile: vi.fn(),
  fetchJudgeAuthorities: vi.fn(),
  canSearch: true,
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchJudgeProfile: mocks.fetchJudgeProfile,
  fetchJudgeAuthorities: mocks.fetchJudgeAuthorities,
}));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) =>
    capability === "authorities:search" ? mocks.canSearch : false,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ judge_id: "judge-datta" }),
}));

import JudgeProfilePage from "@/app/app/courts/judges/[judge_id]/page";

const FILE_NAME = "DLHC010459842019_1_2023-02-14.pdf";
const TITLE = "ASHOK KUMAR vs MUNICIPAL CORPORATION OF DELHI & ORS";
const BLOCKED = {
  state: "blocked",
  label: "Open source",
  open_url: null,
  source_reference: FILE_NAME,
  reason: "This source is recorded as a file name or reference, not a web link, so there is nothing to open.",
  opens_new_tab: true,
  target_type: "authority_document",
  target_id: "auth-ashok",
};
const SHARED = {
  id: "auth-ashok",
  title: TITLE,
  court_name: "Delhi High Court",
  bench_name: "Hon'ble Mr. Justice Sachin Datta",
  decision_date: "2023-02-14",
  case_reference: "W.P.(C) 4521/2019",
  neutral_citation: null,
  source: "ecourts-hc",
  source_reference: FILE_NAME,
  source_action: BLOCKED,
};

const PROFILE = {
  judge: {
    id: "judge-datta",
    court_id: "delhi-hc",
    full_name: "Justice Sachin Datta",
    honorific: "Hon'ble",
    current_position: "Judge",
    is_active: true,
  },
  court: {
    id: "delhi-hc",
    name: "Delhi High Court",
    short_name: "Delhi HC",
    forum_level: "high_court",
    jurisdiction: "Delhi",
    seat_city: "New Delhi",
    hc_catalog_key: "delhi",
    is_active: true,
    created_at: "2026-04-18T00:00:00Z",
  },
  identity_source_action: { ...BLOCKED, source_reference: null, state: "missing", target_type: null, target_id: null },
  aliases: [],
  portfolio_matter_count: 0,
  authority_document_count: 1,
  analytics_eligible_authority_count: 1,
  mapping_coverage_percent: 100,
  coverage_state: "mapped_results",
  coverage_disclaimer: "Coverage is limited to source records mapped to this canonical judge identity.",
  recent_authorities: [
    {
      ...SHARED,
      mapping_confidence: "high",
      mapping_status: "confirmed",
      mapping_evidence: null,
      raw_judge_name: "Sachin Datta",
      role: "author",
      analytics_eligible: true,
    },
  ],
  recent_authorities_has_more: false,
  recent_authorities_next_cursor: null,
  practice_areas: [],
  decision_volume: [],
  career: [],
  analytics: {
    disclaimer: "Descriptive historical context from indexed source records only.",
    sample_size: 1,
    analyzed_document_count: 1,
    sample_size_threshold: 5,
    sample_size_label: "insufficient",
    pattern_claims_suppressed: true,
    limitations: [],
    case_list: [
      {
        ...SHARED,
        practice_area: "Civil / Writ",
        statutes_or_sections: [],
        summary_preview: "The petitioner challenges the demolition notice.",
      },
    ],
    practice_area_counts: [],
    statute_counts: [],
    court_counts: [],
    practice_area_trends: [],
  },
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <JudgeProfilePage />
    </QueryClientProvider>,
  );
}

const VIEWER = "/app/research/authorities/auth-ashok?from=%2Fapp%2Fcourts%2Fjudges%2Fjudge-datta";

describe("Judge profile case lists open the judgment", () => {
  beforeEach(() => {
    mocks.fetchJudgeProfile.mockReset();
    mocks.fetchJudgeProfile.mockResolvedValue(PROFILE);
    mocks.canSearch = true;
  });

  it("opens the viewer for that authority from both case lists", async () => {
    const { container } = renderPage();
    const links = await screen.findAllByRole("link", { name: `Source document: ${TITLE}` });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute("href", VIEWER);
    expect(
      within(screen.getByTestId("judge-source-case-list")).getByRole("link", {
        name: `Source document: ${TITLE}`,
      }),
    ).toBeInTheDocument();
    for (const anchor of Array.from(container.querySelectorAll("a[href]"))) {
      const href = anchor.getAttribute("href") ?? "";
      expect(href, href).toMatch(/^(\/(?!\/)|https?:\/\/|#)/);
      expect(href, href).not.toContain(".pdf");
    }
  });

  it("offers no viewer link to a role that cannot read authorities", async () => {
    mocks.canSearch = false;
    renderPage();
    await screen.findAllByText(TITLE);
    expect(screen.queryByRole("link", { name: /Source document/ })).toBeNull();
  });
});
