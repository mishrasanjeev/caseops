import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { formatLegalDate } from "@/lib/dates";

const {
  useMatterWorkspaceMock,
  fetchBenchStrategyMock,
  fetchMatterIpLinksMock,
  fetchMatterNextActionMock,
  fetchOutsideCounselRecommendationsMock,
  listConflictChecksMock,
  transitionMatterStatusMock,
  updateMatterMock,
  useCapabilityMock,
  useParamsMock,
  toastSuccess,
  toastError,
} = vi.hoisted(() => ({
  useMatterWorkspaceMock: vi.fn(),
  fetchBenchStrategyMock: vi.fn(),
  fetchMatterIpLinksMock: vi.fn(),
  fetchMatterNextActionMock: vi.fn(),
  fetchOutsideCounselRecommendationsMock: vi.fn(),
  listConflictChecksMock: vi.fn(),
  transitionMatterStatusMock: vi.fn(),
  updateMatterMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  useParamsMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: useMatterWorkspaceMock,
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchBenchStrategy: fetchBenchStrategyMock,
  // The overview's Tags section reads and edits the firm's tags.
  listMatterTags: vi.fn().mockResolvedValue({ tags: [] }),
  // The responsible-lawyer picker and overview read the staff directory.
  listCompanyUsers: vi.fn().mockResolvedValue({ users: [] }),
  fetchResponsibleLawyerCandidates: vi.fn().mockResolvedValue({ matter_id: "m-1", membership_ids: [] }),
  assignMatterTag: vi.fn(),
  removeMatterTag: vi.fn(),
  createMatterTag: vi.fn(),
  // ScheduleHearingDialog reads workspace phone-channel enablement.
  fetchNotificationPreferences: vi.fn().mockResolvedValue({ tenant: { channels: {} } }),
  fetchMatterIpLinks: fetchMatterIpLinksMock,
  fetchMatterNextAction: fetchMatterNextActionMock,
  // The Clients card and the edit form read the Matter's linked clients.
  fetchMatterClientVerification: vi
    .fn()
    .mockResolvedValue({ matter_id: "m-1", clients: [] }),
  listClients: vi.fn().mockResolvedValue({ clients: [], next_cursor: null }),
  assignClientToMatter: vi.fn(),
  unassignClientFromMatter: vi.fn(),
  fetchForumCatalog: vi.fn(),
  listConflictChecks: listConflictChecksMock,
  resolveConflictCheck: vi.fn(),
  runConflictCheck: vi.fn(),
  transitionMatterStatus: transitionMatterStatusMock,
  updateMatter: updateMatterMock,
  fetchOutsideCounselRecommendations: fetchOutsideCounselRecommendationsMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));

vi.mock("next/navigation", () => ({
  useParams: useParamsMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  getStoredContext: () => ({
    company: { id: "comp-1", name: "Test Firm", slug: "test-firm" },
    user: { id: "user-1", email: "counsel@firm.in", full_name: "Test Counsel" },
  }),
}));

import MatterOverviewPage from "@/app/app/matters/[id]/page";

function createClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function withClient(children: ReactNode, client = createClient()) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

// Mutation tests query only inside their own render container. If a test ever
// overruns its deadline, cleanup() empties that container and the abandoned
// user flow fails on its next query instead of driving the next test's page.
function renderOverviewPage() {
  const view = render(withClient(<MatterOverviewPage />));
  return within(view.container);
}

// Replace a field's value with one paste: the field still receives focus and
// real input events, but the page re-renders once per field, not per character.
// Paste targets whichever element has focus, so require focus first: an
// abandoned flow holding a detached field fails here instead of pasting into
// the next test's focused input.
async function replaceText(user: UserEvent, field: HTMLElement, value: string) {
  await user.clear(field);
  expect(field).toHaveFocus();
  expect(field).toHaveDisplayValue("");
  await user.paste(value);
  expect(field).toHaveDisplayValue(value);
}

// Standardized DD-MM-YYYY (BUG-044).
const HEARING_DAY = formatLegalDate("2026-12-08");

const INSUFFICIENT_BENCH = {
  matter_id: "m-1",
  bench_judge_ids: [],
  total_decisions_indexed: 0,
  evidence_quality: "insufficient",
  top_authorities: [],
  top_statute_sections: [],
  disclaimer: "Not legal advice.",
};

const BASE_DATA = {
  matter: {
    id: "m-1",
    title: "Test Matter",
    matter_code: "T-1",
    opposing_party: null as string | null,
    description: "A short description.",
    status: "active",
    lifecycle_version: 3,
    practice_area: "Civil",
    forum_level: "high_court",
    court_forum_number: "Court 7",
    updated_at: "2026-07-15T08:30:00Z",
  },
  tasks: [],
  hearings: [],
  court_orders: [],
  activity: [],
  notes: [],
};

describe("MatterOverviewPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useMatterWorkspaceMock.mockReset();
    fetchBenchStrategyMock.mockReset();
    fetchMatterIpLinksMock.mockReset();
    fetchMatterIpLinksMock.mockResolvedValue({
      matter_id: "m-1",
      links: [],
      count: 0,
      active_count: 0,
    });
    fetchMatterNextActionMock.mockReset();
    fetchMatterNextActionMock.mockResolvedValue(null);
    fetchOutsideCounselRecommendationsMock.mockReset();
    fetchOutsideCounselRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      matter_title: "Test Matter",
      matter_code: "T-1",
      generated_at: "2026-08-28T10:00:00Z",
      results: [],
    });
    updateMatterMock.mockReset();
    transitionMatterStatusMock.mockReset();
    updateMatterMock.mockResolvedValue(BASE_DATA.matter);
    listConflictChecksMock.mockReset();
    listConflictChecksMock.mockResolvedValue({ matter_id: "m-1", checks: [] });
    useCapabilityMock.mockReset();
    useParamsMock.mockReset();
    useParamsMock.mockReturnValue({ id: "m-1" });
    toastSuccess.mockReset();
    toastError.mockReset();
    useCapabilityMock.mockImplementation(() => false);
  });

  it("renders the matter summary card with the description text", async () => {
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Statistical analysis based on indexed decisions only.",
    });
    render(withClient(<MatterOverviewPage />));
    expect(await screen.findByText("A short description.")).toBeInTheDocument();
    expect(screen.getByText(/Matter summary/i)).toBeInTheDocument();
    expect(screen.getByText("Court 7")).toBeInTheDocument();
  });

  it("mounts the BenchStrategyPanel sibling of CounselRecommendationsCard", async () => {
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });
    useCapabilityMock.mockImplementation((capability: string) => capability === "outside_counsel:recommend");
    fetchOutsideCounselRecommendationsMock.mockResolvedValue({
      results: [
        { counsel_id: "c-1", counsel_name: "First Panel Counsel", score: 0.93, panel_status: "preferred",
          total_matters_count: 3, active_matters_count: 2, approved_spend_minor: 0,
          evidence: ["Same jurisdiction", "Same practice", "Available", "Known budget", "Prior work"] },
        { counsel_id: "c-2", counsel_name: "Second Panel Counsel", score: 0.87, panel_status: "active",
          total_matters_count: 1, active_matters_count: 0, approved_spend_minor: 0, evidence: ["Related practice"] },
      ],
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: ["j-1"],
      total_decisions_indexed: 5,
      evidence_quality: "weak",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });
    render(withClient(<MatterOverviewPage />));
    await waitFor(() =>
      expect(screen.getByTestId("bench-strategy-panel")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("bench-strategy-disclaimer")).toBeInTheDocument();
    const first = await screen.findByText("First Panel Counsel");
    const second = screen.getByText("Second Panel Counsel");
    const firstToggle = first.closest("summary")!;
    const secondToggle = second.closest("summary")!;
    expect(first).toBeVisible();
    expect(second).toBeVisible();
    expect(screen.getByText("Prior work")).not.toBeVisible();
    const user = userEvent.setup();
    await user.click(firstToggle);
    expect(screen.getByText("Prior work")).toBeVisible();
    expect(screen.getByText("Related practice")).not.toBeVisible();
    await user.click(secondToggle);
    expect(screen.getByText("Related practice")).toBeVisible();
    await user.click(firstToggle);
    expect(firstToggle).toHaveFocus();
    expect(screen.getByText("Prior work")).not.toBeVisible();
    expect(screen.getByText("Related practice")).toBeVisible();
  });

  it("renders nothing when useMatterWorkspace returns no data (loading)", () => {
    useMatterWorkspaceMock.mockReturnValue({ data: null });
    const { container } = render(withClient(<MatterOverviewPage />));
    expect(container.firstChild).toBeNull();
  });

  it("remounts record-bound conflict review state when the routed matter changes", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "conflicts:run",
    );
    let currentData = {
      ...BASE_DATA,
      matter: {
        ...BASE_DATA.matter,
        opposing_party: "First Counterparty",
      },
    };
    useMatterWorkspaceMock.mockImplementation(() => ({ data: currentData }));
    listConflictChecksMock.mockImplementation((matterId: string) =>
      Promise.resolve({ matter_id: matterId, checks: [] }),
    );
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const view = render(
      <QueryClientProvider client={client}>
        <MatterOverviewPage />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByTestId("conflict-run-open"));
    expect(screen.getByTestId("conflict-run-opposing")).toHaveValue(
      "First Counterparty",
    );

    currentData = {
      ...BASE_DATA,
      matter: {
        ...BASE_DATA.matter,
        id: "m-2",
        matter_code: "T-2",
        opposing_party: "Second Counterparty",
      },
    };
    useParamsMock.mockReturnValue({ id: "m-2" });
    view.rerender(
      <QueryClientProvider client={client}>
        <MatterOverviewPage />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(listConflictChecksMock).toHaveBeenCalledWith(
        "m-2",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(screen.queryByTestId("conflict-run-opposing")).toBeNull();
    await userEvent.click(screen.getByTestId("conflict-run-open"));
    expect(await screen.findByTestId("conflict-run-opposing")).toHaveValue(
      "Second Counterparty",
    );
  });

  it("sequences support reads after the primary workspace is available", async () => {
    useCapabilityMock.mockReturnValue(true);
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });

    let resolveNextAction!: (value: null) => void;
    let resolveIpLinks!: (value: {
      matter_id: string;
      links: never[];
      count: number;
      active_count: number;
    }) => void;
    let resolveConflicts!: (value: { matter_id: string; checks: never[] }) => void;
    let resolveCounsel!: (value: {
      matter_id: string;
      matter_title: string;
      matter_code: string;
      generated_at: string;
      results: never[];
    }) => void;
    fetchMatterNextActionMock.mockReturnValue(
      new Promise((resolve) => {
        resolveNextAction = resolve;
      }),
    );
    fetchMatterIpLinksMock.mockReturnValue(
      new Promise((resolve) => {
        resolveIpLinks = resolve;
      }),
    );
    listConflictChecksMock.mockReturnValue(
      new Promise((resolve) => {
        resolveConflicts = resolve;
      }),
    );
    fetchOutsideCounselRecommendationsMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCounsel = resolve;
      }),
    );
    fetchBenchStrategyMock.mockReturnValue(new Promise(() => undefined));

    render(withClient(<MatterOverviewPage />));

    await waitFor(() => expect(fetchMatterNextActionMock).toHaveBeenCalledTimes(1));
    expect(fetchMatterIpLinksMock).not.toHaveBeenCalled();
    expect(listConflictChecksMock).not.toHaveBeenCalled();
    expect(fetchOutsideCounselRecommendationsMock).not.toHaveBeenCalled();
    expect(fetchBenchStrategyMock).not.toHaveBeenCalled();

    resolveNextAction(null);
    await waitFor(() => expect(fetchMatterIpLinksMock).toHaveBeenCalledTimes(1));
    expect(listConflictChecksMock).not.toHaveBeenCalled();

    resolveIpLinks({ matter_id: "m-1", links: [], count: 0, active_count: 0 });
    await waitFor(() => expect(listConflictChecksMock).toHaveBeenCalledTimes(1));
    expect(fetchOutsideCounselRecommendationsMock).not.toHaveBeenCalled();

    resolveConflicts({ matter_id: "m-1", checks: [] });
    await waitFor(() =>
      expect(fetchOutsideCounselRecommendationsMock).toHaveBeenCalledTimes(1),
    );
    expect(fetchBenchStrategyMock).not.toHaveBeenCalled();

    resolveCounsel({
      matter_id: "m-1",
      matter_title: "Test Matter",
      matter_code: "T-1",
      generated_at: "2026-08-28T10:00:00Z",
      results: [],
    });
    await waitFor(() => expect(fetchBenchStrategyMock).toHaveBeenCalledTimes(1));

    for (const call of [
      fetchMatterNextActionMock.mock.calls[0],
      fetchMatterIpLinksMock.mock.calls[0],
      listConflictChecksMock.mock.calls[0],
      fetchOutsideCounselRecommendationsMock.mock.calls[0],
      fetchBenchStrategyMock.mock.calls[0],
    ]) {
      expect(call?.at(-1)).toEqual(
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    }
  });

  it("does not treat cancelled hearings as upcoming on the overview", () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        hearings: [
          {
            id: "h-cancelled",
            hearing_on: "2026-06-12",
            purpose: "Cancelled mention",
            status: "cancelled",
          },
        ],
      },
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });

    render(withClient(<MatterOverviewPage />));

    expect(
      screen.getByTestId("matter-overview-no-hearings"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Cancelled mention")).toBeNull();
  });

  // UX rework Phase 1 (FT-139). A hearing date is a calendar day. The card
  // used to format it as an instant, so a date-only hearing read
  // "Dec 08, 2026, 05:30 AM" in India (midnight UTC) and "12:00 AM" in UTC.
  it("shows a date-only hearing as a date, with no time of day", () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        hearings: [
          {
            id: "h-date-only",
            hearing_on: "2026-12-08",
            purpose: "Next hearing",
            status: "scheduled",
            time_status: "time_not_published",
            hearing_time: null,
            session_label: null,
            timezone: "Asia/Kolkata",
          },
        ],
      },
    });
    fetchBenchStrategyMock.mockResolvedValue(INSUFFICIENT_BENCH);

    render(withClient(<MatterOverviewPage />));

    const when = screen.getByTestId("matter-overview-hearing-when-h-date-only");
    expect(when.textContent).toBe(HEARING_DAY);
    expect(when).not.toHaveTextContent(/\d{1,2}:\d{2}/);
    expect(when).not.toHaveTextContent(/\b(am|pm)\b/i);
  });

  it("adds the time of day only when the hearing records one", () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        hearings: [
          {
            id: "h-exact",
            hearing_on: "2026-12-08",
            status: "scheduled",
            time_status: "exact",
            hearing_time: "10:30:00",
            session_label: null,
            timezone: "Asia/Kolkata",
          },
          {
            id: "h-session",
            hearing_on: "2026-12-08",
            status: "scheduled",
            time_status: "session",
            hearing_time: null,
            session_label: "Afternoon",
            timezone: "Asia/Kolkata",
          },
        ],
      },
    });
    fetchBenchStrategyMock.mockResolvedValue(INSUFFICIENT_BENCH);

    render(withClient(<MatterOverviewPage />));

    expect(
      screen.getByTestId("matter-overview-hearing-when-h-exact").textContent,
    ).toBe(`${HEARING_DAY} · 10:30 Asia/Kolkata`);
    expect(
      screen.getByTestId("matter-overview-hearing-when-h-session").textContent,
    ).toBe(`${HEARING_DAY} · Afternoon`);
  });

  it("lets matter editors correct matter details from the overview", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        matter: {
          ...BASE_DATA.matter,
          client_name: "Old Client",
          opposing_party: "Old Opponent",
          case_number: "OLD-1",
          cnr_number: "OLD-CNR",
          practice_area: "Civil",
          court_name: "Old Court",
          court_forum_number: "Court 3",
          judge_name: "Old Bench",
          next_hearing_on: "2026-07-10",
        },
      },
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });

    const user = userEvent.setup();
    const page = renderOverviewPage();

    await user.click(page.getByTestId("matter-edit-open"));
    await replaceText(user, page.getByTestId("matter-edit-title"), "Corrected Matter");
    await replaceText(user, page.getByTestId("matter-edit-code"), "fixed-2026-001");
    await replaceText(user, page.getByTestId("matter-edit-client"), "Correct Client");
    await replaceText(user, page.getByTestId("matter-edit-opposing"), "Correct Opponent");
    await replaceText(user, page.getByTestId("matter-edit-case-number"), "CASE-99");
    await replaceText(user, page.getByTestId("matter-edit-cnr-number"), "DLHC0100992026");
    await replaceText(user, page.getByTestId("matter-edit-court-forum-number"), "Court 12");
    await user.click(page.getByTestId("matter-edit-save"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Matter updated."));
    // Only the corrected fields are sent, with the loaded OCC token and no status.
    expect(updateMatterMock).toHaveBeenCalledTimes(1);
    expect(updateMatterMock.mock.calls[0]).toEqual([
      {
        matterId: "m-1",
        expected_updated_at: "2026-07-15T08:30:00Z",
        title: "Corrected Matter",
        matter_code: "FIXED-2026-001",
        client_name: "Correct Client",
        opposing_party: "Correct Opponent",
        case_number: "CASE-99",
        cnr_number: "DLHC0100992026",
        court_forum_number: "Court 12",
      },
    ]);
    expect(transitionMatterStatusMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    // The settled mutation closes the editor.
    await waitFor(() => expect(page.queryByTestId("matter-edit-form")).not.toBeInTheDocument());
    expect(page.getByTestId("matter-edit-open")).toBeEnabled();
  });

  it("Uday 2026-11-29: adds, shows and clears a claim from the overview", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({
      data: { ...BASE_DATA, matter: { ...BASE_DATA.matter, claim_amount_minor: null } },
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });
    const user = userEvent.setup();
    const page = renderOverviewPage();

    await user.click(page.getByTestId("matter-edit-open"));
    const amount = page.getByTestId("matter-edit-claim-amount");
    await replaceText(user, amount, "12.345");
    expect(page.getByTestId("matter-edit-save")).toBeDisabled();
    expect(page.getByRole("alert")).toHaveTextContent(/at most two decimals/);
    await replaceText(user, amount, "2,50,000.50");
    await user.selectOptions(page.getByTestId("matter-edit-claim-currency"), "USD");
    await replaceText(user, page.getByTestId("matter-edit-claim-notes"), "Principal and interest");
    await user.click(page.getByTestId("matter-edit-save"));

    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock.mock.calls[0]).toEqual([
      {
        matterId: "m-1",
        expected_updated_at: "2026-07-15T08:30:00Z",
        claim_amount_minor: 25_000_050,
        claim_currency: "USD",
        claim_amount_notes: "Principal and interest",
      },
    ]);
  });

  it("Uday sweep 2026-11-29: sets the responsible lawyer the IP portfolio reports", async () => {
    const endpoints = await import("@/lib/api/endpoints");
    vi.mocked(endpoints.listCompanyUsers).mockResolvedValue({
      users: [
        {
          membership_id: "mem-2",
          user_id: "u-2",
          full_name: "Asha Rao",
          email: "asha@firm.in",
          role: "member",
          membership_active: true,
          user_active: true,
        },
        {
          membership_id: "mem-walled",
          user_id: "u-3",
          full_name: "Walled Colleague",
          email: "walled@firm.in",
          role: "member",
          membership_active: true,
          user_active: true,
        },
      ],
    } as never);
    // The server excludes the walled colleague; the picker must not offer them.
    vi.mocked(endpoints.fetchResponsibleLawyerCandidates).mockResolvedValue({
      matter_id: "m-1",
      membership_ids: ["mem-2"],
    });
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });
    const user = userEvent.setup();
    const page = renderOverviewPage();
    await user.click(page.getByTestId("matter-edit-open"));
    const picker = page.getByLabelText("Responsible lawyer");
    await waitFor(() => expect(picker).toBeEnabled());
    await waitFor(() =>
      expect(within(picker).queryByRole("option", { name: /Asha Rao/ })).not.toBeNull(),
    );
    expect(within(picker).queryByRole("option", { name: /Walled Colleague/ })).toBeNull();
    await user.selectOptions(picker, "mem-2");
    await user.click(page.getByTestId("matter-edit-save"));
    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock.mock.calls[0]).toEqual([
      {
        matterId: "m-1",
        expected_updated_at: "2026-07-15T08:30:00Z",
        responsible_lawyer_membership_id: "mem-2",
      },
    ]);
  });

  it("Uday 2026-11-29: shows the saved claim and clears it with a blank amount", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        matter: {
          ...BASE_DATA.matter,
          claim_amount_minor: 25_000_000,
          claim_currency: "INR",
          claim_amount_notes: "Pleaded amount",
        },
      },
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });
    const user = userEvent.setup();
    const page = renderOverviewPage();
    expect(page.getByText("₹2,50,000")).toBeInTheDocument();
    expect(page.getByText("Pleaded amount")).toBeInTheDocument();

    await user.click(page.getByTestId("matter-edit-open"));
    expect(page.getByTestId("matter-edit-claim-amount")).toHaveValue("250000");
    await user.clear(page.getByTestId("matter-edit-claim-amount"));
    await user.click(page.getByTestId("matter-edit-save"));
    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock.mock.calls[0]).toEqual([
      {
        matterId: "m-1",
        expected_updated_at: "2026-07-15T08:30:00Z",
        claim_amount_minor: null,
      },
    ]);
  });

  it("activates an Intake matter without requiring a conflict check", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        matter: {
          ...BASE_DATA.matter,
          status: "intake",
          client_name: "Neutral Client",
          opposing_party: "Existing Client",
          practice_area: "litigation",
          court_name: "Delhi High Court",
        },
      },
    });
    updateMatterMock.mockResolvedValue({
      ...BASE_DATA.matter,
      status: "active",
      updated_at: "2026-07-22T08:30:00Z",
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });
    const client = createClient();
    let finishInvalidation: (() => void) | undefined;
    const invalidation = new Promise<void>((resolve) => {
      finishInvalidation = resolve;
    });
    const invalidateQueries = vi
      .spyOn(client, "invalidateQueries")
      .mockImplementation(() => invalidation);

    render(withClient(<MatterOverviewPage />, client));

    await userEvent.click(screen.getByTestId("matter-edit-open"));
    await userEvent.selectOptions(
      screen.getByTestId("matter-edit-status"),
      "active",
    );
    expect(screen.queryByTestId("matter-edit-active-conflict-hint")).toBeNull();
    await userEvent.click(screen.getByTestId("matter-edit-save"));

    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock).toHaveBeenCalledWith({
      matterId: "m-1",
      expected_updated_at: "2026-07-15T08:30:00Z",
      status: "active",
    });
    await waitFor(() =>
      expect(screen.queryByTestId("matter-edit-form")).not.toBeInTheDocument(),
    );
    expect(invalidateQueries).toHaveBeenCalledExactlyOnceWith({
      queryKey: ["matters"],
    });
    expect(screen.queryByTestId("matter-edit-conflict-gate")).toBeNull();
    finishInvalidation?.();
  });

  it("does not replay untouched status and surfaces a rejected stale metadata edit", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });
    updateMatterMock.mockRejectedValue({
      name: "ApiError",
      status: 409,
      detail:
        "Matter changed after this page was loaded. Refresh and try again.",
      problemType: null,
      data: null,
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });

    render(withClient(<MatterOverviewPage />));
    await userEvent.click(screen.getByTestId("matter-edit-open"));
    fireEvent.change(screen.getByTestId("matter-edit-title"), {
      target: { value: "Stale title edit" },
    });
    await userEvent.click(screen.getByTestId("matter-edit-save"));

    expect(
      await screen.findByTestId("matter-edit-stale-write"),
    ).toHaveTextContent(/changed in another session/i);
    expect(updateMatterMock).toHaveBeenCalledWith({
      matterId: "m-1",
      expected_updated_at: "2026-07-15T08:30:00Z",
      title: "Stale title edit",
    });
  });

  it("closes an edit left open when the matter is disposed from its menu", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    let currentData = BASE_DATA;
    useMatterWorkspaceMock.mockImplementation(() => ({ data: currentData }));

    const view = render(withClient(<MatterOverviewPage />));
    await userEvent.click(screen.getByTestId("matter-edit-open"));
    expect(screen.getByTestId("matter-edit-form")).toBeInTheDocument();

    currentData = { ...BASE_DATA, matter: { ...BASE_DATA.matter, status: "disposed" } };
    view.rerender(withClient(<MatterOverviewPage />));

    await waitFor(() =>
      expect(screen.queryByTestId("matter-edit-form")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("matter-edit-open")).toBeNull();
  });

  it("keeps the reason a save was refused when the reload shows someone else disposed the matter", async () => {
    // Someone else disposed the matter while this person was editing it. The
    // save is refused and the page reloads the record, which is now disposed.
    // Closing the edit at that moment removed the only explanation.
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    let currentData = BASE_DATA;
    useMatterWorkspaceMock.mockImplementation(() => ({ data: currentData }));
    updateMatterMock.mockRejectedValue({
      name: "ApiError",
      status: 409,
      detail:
        "Matter changed after this page was loaded. Refresh and try again.",
      problemType: null,
      data: null,
    });

    const view = render(withClient(<MatterOverviewPage />));
    await userEvent.click(screen.getByTestId("matter-edit-open"));
    fireEvent.change(screen.getByTestId("matter-edit-title"), {
      target: { value: "Stale title edit" },
    });
    await userEvent.click(screen.getByTestId("matter-edit-save"));
    await screen.findByTestId("matter-edit-stale-write");

    currentData = { ...BASE_DATA, matter: { ...BASE_DATA.matter, status: "disposed" } };
    view.rerender(withClient(<MatterOverviewPage />));

    expect(screen.queryByTestId("matter-edit-open")).toBeNull();
    const refused = screen.getByTestId("matter-edit-stale-write");
    expect(refused).toHaveTextContent(/changed in another session/i);
    // A disposed matter has no editor to reopen, so the message does not say to.
    expect(refused).toHaveTextContent("The matter is now Disposed and cannot be edited.");
    expect(refused).not.toHaveTextContent(/reopen the editor/i);
    expect(screen.getByTestId("matter-edit-title")).toHaveValue("Stale title edit");

    // Cancelling ends the edit; a disposed matter offers no way back in.
    await userEvent.click(screen.getByTestId("matter-edit-cancel"));
    await waitFor(() =>
      expect(screen.queryByTestId("matter-edit-form")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("matter-edit-open")).toBeNull();
  });

  it("keeps the editor's original OCC token and dirty-field baseline across a refetch", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    let currentData = BASE_DATA;
    useMatterWorkspaceMock.mockImplementation(() => ({ data: currentData }));
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });

    const view = render(withClient(<MatterOverviewPage />));
    await userEvent.click(screen.getByTestId("matter-edit-open"));
    fireEvent.change(screen.getByTestId("matter-edit-title"), {
      target: { value: "User draft from the original record" },
    });

    currentData = {
      ...BASE_DATA,
      matter: {
        ...BASE_DATA.matter,
        title: "Server title after refetch",
        opposing_party: "Server-side opposing party",
        status: "on_hold",
        updated_at: "2026-07-15T09:45:00Z",
      },
    };
    view.rerender(withClient(<MatterOverviewPage />));

    expect(screen.getByTestId("matter-edit-title")).toHaveValue(
      "User draft from the original record",
    );
    await userEvent.click(screen.getByTestId("matter-edit-save"));

    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock).toHaveBeenCalledWith({
      matterId: "m-1",
      expected_updated_at: "2026-07-15T08:30:00Z",
      title: "User draft from the original record",
    });
  });

  it("hides metadata and hearing write affordances for a disposed matter", () => {
    useCapabilityMock.mockReturnValue(true);
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        matter: { ...BASE_DATA.matter, status: "disposed" },
      },
    });
    fetchBenchStrategyMock.mockResolvedValue({
      matter_id: "m-1",
      bench_judge_ids: [],
      total_decisions_indexed: 0,
      evidence_quality: "insufficient",
      top_authorities: [],
      top_statute_sections: [],
      disclaimer: "Not legal advice.",
    });

    render(withClient(<MatterOverviewPage />));

    expect(screen.queryByTestId("matter-edit-open")).not.toBeInTheDocument();
    expect(screen.queryByTestId("matter-forum-edit")).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("schedule-hearing-open")).toHaveLength(0);
    // The hearings card now leads the page; a matter that is finished is told
    // what is so, not asked to add a hearing it cannot add.
    const noHearings = screen.getByTestId("matter-overview-no-hearings");
    expect(noHearings).toHaveTextContent("No hearings are scheduled on this matter.");
    expect(noHearings).not.toHaveTextContent(/add one/i);
  });

  it("asks an open matter with no hearings to add one, and gives the hearings card the full row", () => {
    useCapabilityMock.mockReturnValue(true);
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });

    render(withClient(<MatterOverviewPage />));

    const noHearings = screen.getByTestId("matter-overview-no-hearings");
    expect(noHearings).toHaveTextContent(/No hearings scheduled yet — add one/);
    // No open tasks and no order on this matter: nothing sits beside it.
    expect(noHearings.className).toContain("lg:col-span-3");
  });

  // 6 December 2026: the plan's order for the Overview is hearings, open
  // tasks, latest documents, then the summary.
  it("shows the three latest documents with a link to each and to the rest", async () => {
    const doc = (n: number) => ({
      id: `doc-${n}`,
      original_filename: `Order ${n}.pdf`,
      created_at: `2026-07-1${n}T09:00:00Z`,
    });
    // Newest first, as the server sends them.
    useMatterWorkspaceMock.mockReturnValue({
      data: { ...BASE_DATA, attachments: [doc(5), doc(4), doc(3), doc(2), doc(1)] },
    });
    renderOverviewPage();
    const card = await screen.findByTestId("matter-overview-documents");
    const links = within(card).getAllByRole("link").filter((link) => /Order \d\.pdf/.test(link.textContent ?? ""));
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Order 5.pdf", "/app/matters/m-1/documents/doc-5/view"],
      ["Order 4.pdf", "/app/matters/m-1/documents/doc-4/view"],
      ["Order 3.pdf", "/app/matters/m-1/documents/doc-3/view"],
    ]);
    expect(within(card).getByTestId("matter-overview-documents-count")).toHaveTextContent("Showing 3 of 5 documents.");
    expect(within(card).getByRole("link", { name: "View all documents" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/documents",
    );
    // It comes before the summary.
    const summary = screen.getByText("Matter summary");
    expect(card.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows no documents card when the matter has none, or the payload carries no list", async () => {
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });
    renderOverviewPage();
    expect(await screen.findByText("Matter summary")).toBeInTheDocument();
    expect(screen.queryByTestId("matter-overview-documents")).not.toBeInTheDocument();
  });

  it("opens Edit matter with core fields, expanded collapsible details, deduplicated forum summary, and Forum & Court focus handoff", async () => {
    const endpoints = await import("@/lib/api/endpoints");
    vi.mocked(endpoints.listCompanyUsers).mockClear();
    vi.mocked(endpoints.listMatterTags).mockClear();
    vi.mocked(endpoints.fetchResponsibleLawyerCandidates).mockClear();

    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...BASE_DATA,
        matter: {
          id: "m-1",
          title: "Minimal Matter",
          matter_code: "MIN-1",
          client_name: "Acme Ltd",
          opposing_party: null,
          description: null,
          status: "active",
          lifecycle_version: 1,
          practice_area: "Commercial",
          forum_level: "high_court",
          court_name: "Delhi High Court",
          court_forum_number: null,
          updated_at: "2026-07-15T08:30:00Z",
        },
      },
    });
    fetchBenchStrategyMock.mockResolvedValue(INSUFFICIENT_BENCH);

    const user = userEvent.setup();
    const page = renderOverviewPage();

    // Initial mount never enables users, matter-tags, or responsible-lawyer-candidates queries
    expect(endpoints.listCompanyUsers).not.toHaveBeenCalled();
    expect(endpoints.listMatterTags).not.toHaveBeenCalled();
    expect(endpoints.fetchResponsibleLawyerCandidates).not.toHaveBeenCalled();

    await user.click(page.getByTestId("matter-edit-open"));

    // Duplicate raw forum controls are removed in favor of read-only summary + jump button
    expect(page.queryByTestId("matter-edit-forum-level")).toBeNull();
    expect(page.queryByTestId("matter-edit-court")).toBeNull();
    const forumSummary = page.getByTestId("matter-edit-forum-summary");
    expect(forumSummary).toHaveTextContent("Delhi High Court");
    expect(forumSummary).toHaveTextContent("High Court");

    // 5 core fields are visible and Edit mode opens with details expanded by default
    expect(page.getByTestId("matter-edit-title")).toBeVisible();
    expect(page.getByTestId("matter-edit-code")).toBeVisible();
    expect(page.getByTestId("matter-edit-status")).toBeVisible();
    expect(page.getByTestId("matter-edit-practice-area")).toBeVisible();
    expect(page.getByTestId("matter-edit-client")).toBeVisible();

    const moreToggle = page.getByTestId("matter-edit-more-details");
    expect(moreToggle).toHaveAttribute("aria-expanded", "true");
    expect(page.getByTestId("matter-edit-details")).not.toHaveAttribute("hidden");

    // Collapsing and re-expanding More details works cleanly while keeping fields mounted
    await user.click(moreToggle);
    expect(moreToggle).toHaveAttribute("aria-expanded", "false");
    expect(page.getByTestId("matter-edit-details")).toHaveAttribute("hidden");
    expect(page.getByTestId("matter-edit-opposing")).toHaveValue("");

    // Clicking "Edit in Forum & Court section" scrolls #matter-forum-card and transfers keyboard focus
    const forumSection = document.getElementById("matter-forum-card")!;
    const scrollSpy = vi.fn();
    forumSection.scrollIntoView = scrollSpy;
    await replaceText(user, page.getByTestId("matter-edit-title"), "Unsaved Draft Title");
    await user.click(page.getByTestId("matter-edit-forum-jump"));
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(page.getByTestId("matter-forum-edit")).toHaveFocus();
    expect(page.getByTestId("matter-edit-title")).toHaveValue("Unsaved Draft Title");

    // Expanding More details reveals secondary fields and saves cleanly without touching forum_level / court_name
    await user.click(moreToggle);
    expect(moreToggle).toHaveAttribute("aria-expanded", "true");
    expect(page.getByTestId("matter-edit-details")).not.toHaveAttribute("hidden");
    await replaceText(user, page.getByTestId("matter-edit-opposing"), "Beta Industries");
    await user.click(page.getByTestId("matter-edit-save"));

    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock).toHaveBeenCalledWith({
      matterId: "m-1",
      expected_updated_at: "2026-07-15T08:30:00Z",
      title: "Unsaved Draft Title",
      opposing_party: "Beta Industries",
    });
  });

  it("renders opt-in UnsavedDraftBanner inside matter-edit-form, guards dirty edits, allows one-click Cancel, and clears saved draft on save", async () => {
    const autosaveKey = "caseops.autosave.v1:comp-1:user-1:matter-edit:m-1";
    window.localStorage.setItem(
      autosaveKey,
      JSON.stringify({
        savedAt: "2026-12-20T10:30:00Z",
        value: {
          title: "Recovered Matter Title",
          opposingParty: "Recovered Opposing Corp",
        },
      }),
    );

    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useMatterWorkspaceMock.mockReturnValue({ data: BASE_DATA });
    fetchBenchStrategyMock.mockResolvedValue(INSUFFICIENT_BENCH);

    const user = userEvent.setup();
    const page = renderOverviewPage();

    await user.click(page.getByTestId("matter-edit-open"));
    const form = page.getByTestId("matter-edit-form");

    // Keeps setEditDetailsOpen(true) and does NOT auto-overwrite fields on mount.
    expect(page.getByTestId("matter-edit-details")).not.toHaveAttribute("hidden");
    expect(page.getByTestId("matter-edit-title")).toHaveValue("Test Matter");
    expect(
      within(form).getByTestId("unsaved-draft-restore-banner"),
    ).toBeInTheDocument();

    // Opt-in Restore applies saved fields and arms beforeunload guard.
    await user.click(within(form).getByTestId("unsaved-draft-restore-button"));
    expect(page.getByTestId("matter-edit-title")).toHaveValue(
      "Recovered Matter Title",
    );
    expect(page.getByTestId("matter-edit-opposing")).toHaveValue(
      "Recovered Opposing Corp",
    );
    expect(
      within(form).queryByTestId("unsaved-draft-restore-banner"),
    ).not.toBeInTheDocument();

    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    // Cancel works in a single click without being intercepted by navigation guard.
    await user.click(page.getByTestId("matter-edit-cancel"));
    expect(page.queryByTestId("matter-edit-form")).not.toBeInTheDocument();

    // Reopen, edit, let autosave persist, then save -> clears localStorage.
    await user.click(page.getByTestId("matter-edit-open"));
    await replaceText(
      user,
      page.getByTestId("matter-edit-title"),
      "Committed Matter Title",
    );
    await waitFor(() =>
      expect(window.localStorage.getItem(autosaveKey)).not.toBeNull(),
    );

    await user.click(page.getByTestId("matter-edit-save"));
    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(page.queryByTestId("matter-edit-form")).not.toBeInTheDocument(),
    );
    expect(window.localStorage.getItem(autosaveKey)).toBeNull();

    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
  });
});

