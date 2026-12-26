import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  listMattersMock,
  listMattersWithIdleDaysMock,
  listMatterTagsMock,
  fetchMatterTagsSafeMock,
  createMatterMock,
  fetchForumCatalogMock,
  fetchMatterPortfolioHealthMock,
  fetchOutsideCounselRecommendationsMock,
  listConflictChecksMock,
  useMatterWorkspaceMock,
  useCapabilityMock,
  searchParamsState,
} = vi.hoisted(() => ({
  listMattersMock: vi.fn(),
  listMattersWithIdleDaysMock: vi.fn(),
  listMatterTagsMock: vi.fn(),
  fetchMatterTagsSafeMock: vi.fn(),
  createMatterMock: vi.fn(),
  fetchForumCatalogMock: vi.fn(),
  fetchMatterPortfolioHealthMock: vi.fn(),
  fetchOutsideCounselRecommendationsMock: vi.fn(),
  listConflictChecksMock: vi.fn(),
  useMatterWorkspaceMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  searchParamsState: { current: new URLSearchParams() },
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => searchParamsState.current,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: useMatterWorkspaceMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignClientToMatter: vi.fn(),
  assignMatterTag: vi.fn(),
  createClient: vi.fn(),
  createMatter: createMatterMock,
  createMatterTag: vi.fn(),
  fetchBenchStrategy: vi.fn().mockResolvedValue({
    matter_id: "m-1",
    bench_judge_ids: [],
    total_decisions_indexed: 0,
    evidence_quality: "insufficient",
    top_authorities: [],
    top_statute_sections: [],
    disclaimer: "Not legal advice.",
  }),
  fetchForumCatalog: fetchForumCatalogMock,
  fetchMatterClientVerification: vi.fn().mockResolvedValue({ matter_id: "m-1", clients: [] }),
  fetchMatterIpLinks: vi.fn().mockResolvedValue({ matter_id: "m-1", links: [], count: 0, active_count: 0 }),
  fetchMatterNextAction: vi.fn().mockResolvedValue(null),
  fetchMatterPortfolioHealth: fetchMatterPortfolioHealthMock,
  fetchNotificationPreferences: vi.fn().mockResolvedValue({ tenant: { channels: {} } }),
  fetchOutsideCounselRecommendations: fetchOutsideCounselRecommendationsMock,
  fetchResponsibleLawyerCandidates: vi.fn().mockResolvedValue({ matter_id: "m-1", membership_ids: [] }),
  listClients: vi.fn().mockResolvedValue({ clients: [], next_cursor: null }),
  listCompanyUsers: vi.fn().mockResolvedValue({ users: [] }),
  listConflictChecks: listConflictChecksMock,
  listMatterTags: listMatterTagsMock,
  listMatters: listMattersMock,
  removeMatterTag: vi.fn(),
  resolveConflictCheck: vi.fn(),
  runConflictCheck: vi.fn(),
  transitionMatterStatus: vi.fn(),
  unassignClientFromMatter: vi.fn(),
  updateClient: vi.fn(),
  updateMatter: vi.fn(),
}));

vi.mock("@/lib/api/matters-ext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/matters-ext")>();
  return {
    ...actual,
    fetchMatterTagsSafe: fetchMatterTagsSafeMock,
    listMattersWithIdleDays: listMattersWithIdleDaysMock,
  };
});

import MattersPage from "@/app/app/matters/page";
import MatterOverviewPage from "@/app/app/matters/[id]/page";
import PortfolioPage from "@/app/app/portfolio/page";
import { CounselRecommendationsCard } from "@/components/app/CounselRecommendationsCard";
import { NewMatterDialog } from "@/components/app/NewMatterDialog";
import { ConflictCheckCard } from "@/components/matters/ConflictCheckCard";
import { MatterTagFilter } from "@/components/matters/MatterTagFilter";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("BUGS-6 Wave 2 Lane 2A UI requirements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsState.current = new URLSearchParams();
    useCapabilityMock.mockReturnValue(true);
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    listMattersWithIdleDaysMock.mockResolvedValue({ matters: [], next_cursor: null });
    listMatterTagsMock.mockResolvedValue({
      tags: Array.from({ length: 47 }, (_, i) => ({
        id: `tag-${i + 1}`,
        company_id: "c-1",
        name: `Legal Tag ${i + 1}`,
        slug: `legal-tag-${i + 1}`,
      })),
    });
    fetchMatterTagsSafeMock.mockResolvedValue({
      tags: [
        { id: "tag-1", company_id: "c-1", name: "Commercial", slug: "commercial" },
        { id: "tag-2", company_id: "c-1", name: "Arbitration", slug: "arbitration" },
      ],
    });
    fetchForumCatalogMock.mockResolvedValue({
      entries: [
        {
          id: "hc:delhi",
          parent_id: null,
          court_id: "delhi-hc",
          name: "Delhi High Court",
          forum_type: "high_court",
          forum_level: "high_court",
          state: "Delhi",
          district: null,
          city: "New Delhi",
          consumer_level: null,
          source_name: "Baseline",
          source_url: null,
          lineage: "High Court > Delhi > Delhi High Court",
          display_order: 1,
        },
      ],
    });
    listConflictChecksMock.mockResolvedValue({ matter_id: "m-1", checks: [] });
  });

  it("BUG-007: MatterTagFilter uses white surface, hidden scrollbar, and lists all 47 tags", async () => {
    const user = userEvent.setup();
    const tags = Array.from({ length: 47 }, (_, i) => ({
      id: `t-${i + 1}`,
      name: `Tag ${i + 1}`,
      slug: `tag-${i + 1}`,
    }));
    render(
      withClient(
        <MatterTagFilter
          tags={tags}
          value={[]}
          onChange={vi.fn()}
          isPending={false}
          isError={false}
          onRetry={vi.fn()}
        />,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Tag filter" }));
    const list = await screen.findByTestId("matter-tag-filter-list");
    expect(list.className).toContain("scrollbar-none");
    expect(list.className).toContain("overscroll-contain");
    expect(within(list).getAllByRole("menuitemcheckbox")).toHaveLength(47);
  });

  it("BUG-009 & BUG-073: MattersPage removes bulk-tag controls and honors status + idle_days query params", async () => {
    searchParamsState.current = new URLSearchParams("status=active&idle_days=30");
    render(withClient(<MattersPage />));
    await waitFor(() =>
      expect(listMattersWithIdleDaysMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: "active", idle_days: 30 }),
      ),
    );
    expect(await screen.findByTestId("matter-idle-days-pill")).toHaveTextContent("Idle > 30 days");
    expect(screen.queryByText("Bulk tag visible rows")).toBeNull();
    expect(screen.queryByRole("button", { name: /Tag visible/i })).toBeNull();
    expect(screen.queryByTestId("manage-tags-open")).toBeNull();
  });

  it("BUG-010 & BUG-008: NewMatterDialog has multi-select Tags with Other inside dropdown and rejects numeric title", async () => {
    const user = userEvent.setup();
    createMatterMock.mockResolvedValue({
      id: "m-new",
      title: "Commercial recovery suit",
      matter_code: "COM-2026-99",
      status: "active",
      lifecycle_version: 0,
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    });
    render(withClient(<NewMatterDialog />));
    await user.click(screen.getByTestId("new-matter-trigger"));
    await waitFor(() =>
      expect(screen.getByTestId("new-matter-court-combobox")).toHaveValue("Delhi High Court"),
    );

    // BUG-008: numeric-only title is rejected inline.
    await user.type(screen.getByLabelText("Title"), "123456");
    await user.type(screen.getByLabelText("Matter code"), "COM-2026-99");
    await user.type(screen.getByLabelText("Practice area"), "Commercial");
    await user.click(screen.getByRole("button", { name: /Create matter/i }));
    expect(await screen.findByText(/must contain letters/i)).toBeInTheDocument();
    expect(createMatterMock).not.toHaveBeenCalled();

    // Fix title, open More details, select Commercial + Other custom tag.
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Commercial recovery suit");
    await user.click(screen.getByTestId("new-matter-more-details"));
    await user.click(screen.getByTestId("new-matter-tags-trigger"));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Commercial" }));
    await user.click(screen.getByTestId("new-matter-tag-other"));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    const customInput = await screen.findByTestId("new-matter-custom-tag-input");
    await user.type(customInput, "Special Maritime");
    await user.click(screen.getByTestId("new-matter-custom-tag-add"));
    expect(screen.getAllByTestId("new-matter-selected-tag")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: /Create matter/i }));
    await waitFor(() =>
      expect(createMatterMock).toHaveBeenCalledWith(
        expect.objectContaining({
          tag_ids: ["tag-1"],
          tag_names: ["Special Maritime"],
        }),
      ),
    );
  });

  it("BUG-006 (2026-12-21) & BUG-019: ConflictCheckCard right-aligns Run check and renders conflict hold banner", async () => {
    listConflictChecksMock.mockResolvedValue({
      matter_id: "m-1",
      checks: [
        {
          id: "chk-1",
          matter_id: "m-1",
          opposing_party_name: "Tata Power",
          related_party_names: [],
          candidates: [
            { kind: "client", id: "c-1", name: "Tata Power", overlap_reason: "exact match", similarity: 1 },
          ],
          status: "pending",
          resolution_note: null,
          resolved_by_membership_id: null,
          resolved_at: null,
          ran_by_membership_id: "mem-1",
          matter_lifecycle_version: 1,
          ran_at: "2026-12-10T09:00:00Z",
          created_at: "2026-12-10T09:00:00Z",
        },
      ],
    });
    render(
      withClient(
        <ConflictCheckCard
          matterId="m-1"
          matterLifecycleVersion={1}
          matterStatus="on_hold"
          opposingParty="Tata Power"
        />,
      ),
    );
    const container = await screen.findByTestId("conflict-run-action-container");
    expect(container.className).toContain("justify-end");
    expect(await screen.findByTestId("conflict-hold-banner")).toHaveTextContent(
      /Matter on conflict hold/i,
    );
  });

  it("BUG-014: CounselRecommendationsCard filters out inactive counsel strictly", async () => {
    fetchOutsideCounselRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      matter_title: "Matter",
      matter_code: "M-1",
      generated_at: "2026-12-10T09:00:00Z",
      results: [
        {
          counsel_id: "c-active",
          counsel_name: "Active Chambers LLP",
          panel_status: "active",
          score: 8,
          total_matters_count: 2,
          active_matters_count: 1,
          approved_spend_minor: 0,
          evidence: ["Active panel counsel."],
        },
        {
          counsel_id: "c-inactive",
          counsel_name: "Inactive Legacy Counsel",
          panel_status: "inactive",
          score: 5,
          total_matters_count: 1,
          active_matters_count: 0,
          approved_spend_minor: 0,
          evidence: ["Inactive panel status reduces ranking."],
        },
      ],
    });
    render(withClient(<CounselRecommendationsCard matterId="m-1" />));
    expect(await screen.findByText("Active Chambers LLP")).toBeInTheDocument();
    expect(screen.queryByText("Inactive Legacy Counsel")).toBeNull();
  });

  it("BUG-072 & BUG-073: PortfolioPage has clickable summary cards and independent hidden-scrollbar buckets", async () => {
    fetchMatterPortfolioHealthMock.mockResolvedValue({
      company_id: "c-1",
      total_visible_count: 25,
      active_matters_count: 20,
      intake_matters_count: 5,
      hearings_next_7_days_count: 3,
      status_counts: [{ key: "active", count: 20 }],
      forum_level_counts: [{ key: "high_court", count: 25 }],
      practice_area_counts: Array.from({ length: 8 }, (_, i) => ({
        key: `Area ${i + 1}`,
        count: 3,
      })),
      idle_after_days: 30,
      idle_active_count: 4,
      idle_active_matters: [],
      idle_active_limit: 10,
    });
    render(withClient(<PortfolioPage />));
    expect(await screen.findByTestId("portfolio-kpi-total")).toHaveAttribute("href", "/app/matters");
    expect(screen.getByTestId("portfolio-kpi-intake")).toHaveAttribute("href", "/app/intake");
    expect(screen.getByTestId("portfolio-kpi-hearings")).toHaveAttribute("href", "/app/today");
    expect(screen.getByTestId("portfolio-kpi-idle")).toHaveAttribute(
      "href",
      "/app/matters?status=active&idle_days=30",
    );
    const practiceList = screen.getByTestId("portfolio-bucket-by-practice-area");
    expect(practiceList.className).toContain("scrollbar-none");
    expect(practiceList.className).toContain("overscroll-contain");
    expect(within(practiceList).getAllByRole("listitem")).toHaveLength(8);
  });

  it("BUG-010, BUG-015, BUG-016, BUG-024, BUG-025: Matter Overview read-only tags, clean court order link, and separated clickable Upcoming/Completed hearings in DD-MM-YYYY", async () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          title: "Overview Test Matter",
          matter_code: "OV-2026-1",
          status: "active",
          lifecycle_version: 1,
          practice_area: "Commercial",
          forum_level: "high_court",
          tags: [{ id: "t-1", company_id: "c-1", name: "Commercial", slug: "commercial" }],
          updated_at: "2026-12-10T00:00:00Z",
        },
        tasks: [],
        hearings: [
          {
            id: "h-future",
            hearing_on: "2099-05-15",
            status: "scheduled",
            purpose: "Final Arguments",
            forum_name: "Delhi High Court, Court 7",
            judge_name: "Hon. Justice Sharma",
          },
          {
            id: "h-past",
            hearing_on: "2020-01-10",
            status: "scheduled",
            purpose: "Admission Hearing",
            forum_name: "Delhi High Court, Court 2",
          },
        ],
        court_orders: [
          {
            id: "ord-1",
            order_date: "2026-11-25",
            title: "Interim Stay Order",
            summary: "Stay granted pending reply.",
            source: "delhi_high_court_live",
            source_reference: "https://delhihighcourt.nic.in/orders/12345.pdf",
          },
        ],
        attachments: [],
        activity: [],
        notes: [],
      },
    });
    render(withClient(<MatterOverviewPage />));

    // BUG-010: Read-only tag pill on Overview; no tag add/remove controls outside Edit Matter.
    expect(screen.getByTestId("matter-tag-chip")).toHaveTextContent("Commercial");
    expect(screen.queryByRole("combobox", { name: "Add an existing tag" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove tag/i })).toBeNull();

    // BUG-015: Clean court source label without LIVE and clickable external source link.
    expect(screen.getByTestId("matter-overview-last-order-source")).toHaveTextContent("Delhi High Court");
    expect(screen.getByTestId("matter-overview-last-order-source").textContent).not.toMatch(/live/i);
    expect(screen.getByTestId("matter-overview-last-order-link")).toHaveAttribute(
      "href",
      "https://delhihighcourt.nic.in/orders/12345.pdf",
    );

    // BUG-016 / BUG-024 / BUG-025: Past hearing separated into Completed hearings, DD-MM-YYYY, metadata + clickable links.
    const upcoming = screen.getByTestId("matter-overview-upcoming-hearings");
    expect(within(upcoming).getByTestId("matter-overview-hearing-when-h-future")).toHaveTextContent("15-05-2099");
    expect(within(upcoming).getByTestId("matter-overview-hearing-meta-h-future")).toHaveTextContent(
      "Delhi High Court, Court 7 · Hon. Justice Sharma",
    );
    expect(within(upcoming).getByTestId("matter-overview-hearing-link-h-future")).toHaveAttribute(
      "href",
      "/app/matters/m-1/hearings?hearing=h-future",
    );
    expect(within(upcoming).queryByTestId("matter-overview-hearing-link-h-past")).toBeNull();

    const completed = screen.getByTestId("matter-overview-completed-hearings");
    expect(within(completed).getByTestId("matter-overview-hearing-when-h-past")).toHaveTextContent("10-01-2020");
    expect(within(completed).getByTestId("matter-overview-hearing-meta-h-past")).toHaveTextContent(
      "Delhi High Court, Court 2",
    );
    expect(within(completed).getByText("Completed")).toBeInTheDocument();
    expect(within(completed).getByTestId("matter-overview-hearing-link-h-past")).toHaveAttribute(
      "href",
      "/app/matters/m-1/hearings?hearing=h-past",
    );
  });
});
