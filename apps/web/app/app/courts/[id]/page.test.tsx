import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchCourtProfileMock } = vi.hoisted(() => ({
  fetchCourtProfileMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchCourtProfile: fetchCourtProfileMock,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "court-1" }),
}));

import CourtProfilePage from "@/app/app/courts/[id]/page";

function withClient(children: ReactNode, client?: QueryClient) {
  const qc =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

const PROFILE_FIXTURE = {
  court: {
    id: "court-1",
    name: "Delhi High Court",
    short_name: "DHC",
    forum_level: "high_court",
    jurisdiction: "Delhi",
    seat_city: "New Delhi",
  },
  judges: [
    {
      id: "j-1",
      court_id: "court-1",
      full_name: "Amit Mahajan",
      honorific: "Hon'ble Mr. Justice",
      current_position: "Puisne Judge",
      is_active: true,
      mapped_authority_count: 14,
    },
    {
      id: "j-2",
      court_id: "court-1",
      full_name: "Prathiba M. Singh",
      honorific: "Hon'ble Ms. Justice",
      current_position: "Senior Judge",
      is_active: true,
      mapped_authority_count: 32,
    },
  ],
  portfolio_matter_count: 7,
  authority_document_count: 412,
  recent_authorities: [],
  analytics: {
    disclaimer:
      "Descriptive historical context from indexed source records only; not legal advice, not a forecast, and not a forum-selection recommendation.",
    sample_size: 6,
    analyzed_document_count: 6,
    sample_size_threshold: 5,
    sample_size_label: "descriptive",
    pattern_claims_suppressed: false,
    limitations: ["Counts are descriptive metadata from indexed authority records."],
    practice_area_counts: [{ label: "Commercial / Arbitration", count: 4 }],
    statute_counts: [{ label: "Arbitration Act", count: 4 }],
    court_counts: [],
    practice_area_trends: [],
    case_list: [
      {
        id: "auth-1",
        title: "Acme v Zenith",
        court_name: "Delhi High Court",
        bench_name: "Justice A",
        decision_date: "2026-01-01",
        case_reference: "ARB.P. 1/2026",
        neutral_citation: "2026:DHC:1",
        source: "official",
        source_reference: "https://official.example.test/acme.pdf",
        source_action: {
          state: "unverified",
          label: "Open source",
          open_url: null,
          source_reference: "https://official.example.test/acme.pdf",
          reason: "Source host is not verified in the CaseOps legal-source policy.",
          opens_new_tab: true,
          target_type: "authority_document",
          target_id: "auth-1",
        },
        practice_area: "Commercial / Arbitration",
        statutes_or_sections: ["Section 11 Arbitration Act"],
        summary_preview: "Bounded source-backed metadata summary.",
      },
    ],
  },
  benches: [],
};

describe("CourtProfilePage", () => {
  beforeEach(() => {
    fetchCourtProfileMock.mockReset();
    window.history.replaceState(null, "", "/app/courts/court-1");
  });

  it("renders skeleton while profile is loading", () => {
    fetchCourtProfileMock.mockImplementation(() => new Promise(() => {}));
    const { container } = render(withClient(<CourtProfilePage />));
    expect(container.firstChild).not.toBeNull();
  });

  it("renders court header + KPI tiles when profile lands", async () => {
    fetchCourtProfileMock.mockResolvedValue(PROFILE_FIXTURE);
    render(withClient(<CourtProfilePage />));
    expect(await screen.findByText("Delhi High Court")).toBeInTheDocument();
    expect(screen.getByText(/Delhi · New Delhi/)).toBeInTheDocument();
    expect(screen.getByText("Judges on record")).toBeInTheDocument();
    expect(screen.getByText("Your matters here")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByTestId("court-context-explorer")).toBeInTheDocument();
    expect(screen.getByText("Court Context Explorer")).toBeInTheDocument();
    expect(screen.getByText("Acme v Zenith")).toBeInTheDocument();
    expect(screen.getByText("01-01-2026")).toBeInTheDocument();
  });

  it("always renders Court Context Explorer with an explicit empty state when 0 source records exist (BUG-075)", async () => {
    fetchCourtProfileMock.mockResolvedValue({
      ...PROFILE_FIXTURE,
      authority_document_count: 0,
      analytics: {
        ...PROFILE_FIXTURE.analytics,
        sample_size: 0,
        analyzed_document_count: 0,
        sample_size_label: "insufficient",
        case_list: [],
        practice_area_counts: [],
        statute_counts: [],
      },
    });
    render(withClient(<CourtProfilePage />));
    expect(await screen.findByTestId("court-context-explorer")).toBeInTheDocument();
    expect(screen.getByText("No indexed court context yet")).toBeInTheDocument();
    expect(
      screen.getByText(/Sitting judges \(2\) and your matters here \(7\) remain available below/),
    ).toBeInTheDocument();
  });

  it("filters Judges by name/honorific/position and displays empty state when nothing matches (BUG-093)", async () => {
    const user = userEvent.setup();
    fetchCourtProfileMock.mockResolvedValue(PROFILE_FIXTURE);
    render(withClient(<CourtProfilePage />));

    const searchInput = await screen.findByPlaceholderText("Search judges by name...");
    expect(screen.getByText(/Amit Mahajan/)).toBeInTheDocument();
    expect(screen.getByText(/Prathiba M\. Singh/)).toBeInTheDocument();

    await user.type(searchInput, "Prathiba");
    expect(screen.getByText(/Prathiba M\. Singh/)).toBeInTheDocument();
    expect(screen.queryByText(/Amit Mahajan/)).not.toBeInTheDocument();
    expect(window.location.search).toContain("q=Prathiba");

    await user.clear(searchInput);
    await user.type(searchInput, "Senior Judge");
    expect(screen.getByText(/Prathiba M\. Singh/)).toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, "NoSuchJudge");
    expect(screen.getByTestId("court-judges-empty")).toHaveTextContent(
      "No matching judges found",
    );
  });

  it("reuses cached court profile within staleTime when reopening a court (BUG-074)", async () => {
    fetchCourtProfileMock.mockResolvedValue(PROFILE_FIXTURE);
    const sharedClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const first = render(withClient(<CourtProfilePage />, sharedClient));
    expect(await screen.findByText("Delhi High Court")).toBeInTheDocument();
    expect(fetchCourtProfileMock).toHaveBeenCalledTimes(1);
    first.unmount();

    render(withClient(<CourtProfilePage />, sharedClient));
    expect(await screen.findByText("Delhi High Court")).toBeInTheDocument();
    expect(fetchCourtProfileMock).toHaveBeenCalledTimes(1);
  });

  it("renders error state with retry when query fails", async () => {
    fetchCourtProfileMock.mockRejectedValue(new Error("boom"));
    render(withClient(<CourtProfilePage />));
    expect(await screen.findByText(/Could not load court profile/i)).toBeInTheDocument();
  });
});
