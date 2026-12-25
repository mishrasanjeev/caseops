import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchTodayViewMock,
  listMattersMock,
  listDraftsMock,
  listDraftingTemplatesMock,
} = vi.hoisted(() => ({
  fetchTodayViewMock: vi.fn(),
  listMattersMock: vi.fn(),
  listDraftsMock: vi.fn(),
  listDraftingTemplatesMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchTodayView: fetchTodayViewMock,
  listMatters: listMattersMock,
  listDrafts: listDraftsMock,
  listDraftingTemplates: listDraftingTemplatesMock,
}));

const { canCreateMatter, canCreateDraft } = vi.hoisted(() => ({
  canCreateMatter: { current: false },
  canCreateDraft: { current: true },
}));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) =>
    (capability === "matters:create" && canCreateMatter.current) ||
    (capability === "drafts:create" && canCreateDraft.current),
}));

import DraftingHubPage from "@/app/app/drafting/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("DraftingHubPage", () => {
  beforeEach(() => {
    fetchTodayViewMock.mockReset();
    listMattersMock.mockReset();
    listDraftsMock.mockReset();
    listDraftingTemplatesMock.mockReset();
    canCreateMatter.current = false;
    canCreateDraft.current = true;
    fetchTodayViewMock.mockResolvedValue({
      today: "2026-12-20",
      horizon_days: 7,
      hearings_next_7d: [],
      deadlines_next_7d: [],
      tasks_due_or_overdue: [],
      drafts_in_review: [],
      overdue_invoices: [],
      ip_coverage_actions: [],
    });
    listDraftsMock.mockResolvedValue({ drafts: [] });
    listDraftingTemplatesMock.mockResolvedValue([
      {
        template_type: "bail",
        display_name: "Bail application",
        summary: "Regular bail application under BNSS s.483",
        statutory_basis: ["BNSS s.483"],
        focus: "criminal",
      },
      {
        template_type: "writ_petition",
        display_name: "Writ petition",
        summary: "High Court writ petition under Article 226",
        statutory_basis: ["Constitution of India Art. 226"],
        focus: "constitutional",
      },
    ]);
  });

  it("renders recent drafts first across visible matters before the matter directory", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
    });
    listDraftsMock.mockResolvedValue({
      drafts: [
        {
          id: "d-10",
          matter_id: "m1",
          title: "Written Statement Draft",
          draft_type: "brief",
          template_type: "written_statement",
          status: "draft",
          review_required: false,
          versions: [{ id: "v1", revision: 2 }],
          created_at: "2026-12-18T00:00:00Z",
          updated_at: "2026-12-19T12:00:00Z",
        },
      ],
    });

    render(withClient(<DraftingHubPage />));
    expect(screen.getByRole("heading", { level: 1, name: "Drafting" })).toBeInTheDocument();
    await waitFor(() => expect(listMattersMock).toHaveBeenCalled());

    const draftLink = await screen.findByTestId("drafting-hub-draft-d-10");
    const draftsCard = screen.getByTestId("drafting-hub-recent-drafts");
    expect(draftsCard).toHaveTextContent("Written Statement Draft");
    expect(draftsCard).toHaveTextContent("ACME-1 · Acme v Smith");
    expect(draftsCard).toHaveTextContent("Revision 2");
    expect(draftLink).toHaveAttribute(
      "href",
      "/app/matters/m1/drafts/d-10",
    );
    expect(screen.queryByTestId("drafting-hub-awaiting-review")).toBeNull();
  });

  it("walks through New draft -> pick matter -> pick template and links straight to the template stepper", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
    });

    render(withClient(<DraftingHubPage />));
    const newDraftBtn = await screen.findByTestId("drafting-hub-new-draft");
    fireEvent.click(newDraftBtn);

    const matterOption = await screen.findByTestId("new-draft-pick-matter-ACME-1");
    fireEvent.click(matterOption);

    const bailLink = await screen.findByTestId("new-draft-template-bail");
    expect(bailLink).toHaveAttribute("href", "/app/matters/m1/drafts/new?type=bail");
    expect(screen.getByTestId("new-draft-template-scratch")).toHaveAttribute(
      "href",
      "/app/matters/m1/drafts/new?mode=scratch",
    );

    fireEvent.change(screen.getByTestId("new-draft-template-search"), {
      target: { value: "writ" },
    });
    expect(screen.queryByTestId("new-draft-template-bail")).toBeNull();
    expect(screen.getByTestId("new-draft-template-writ_petition")).toHaveAttribute(
      "href",
      "/app/matters/m1/drafts/new?type=writ_petition",
    );
  });

  it("surfaces drafts awaiting review above the recent drafts list with direct links and humanised labels", async () => {
    fetchTodayViewMock.mockResolvedValue({
      today: "2026-12-20",
      horizon_days: 7,
      hearings_next_7d: [],
      deadlines_next_7d: [],
      tasks_due_or_overdue: [],
      drafts_in_review: [
        {
          id: "d-42",
          matter: { id: "m1", matter_code: "ACME-1", title: "Acme v Smith" },
          title: "Rejoinder Affidavit",
          draft_type: "affidavit",
          template_type: "affidavit",
          updated_at_iso: "2026-12-19T10:30:00Z",
        },
      ],
      overdue_invoices: [],
      ip_coverage_actions: [],
    });
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
    });

    render(withClient(<DraftingHubPage />));

    const reviewCard = await screen.findByTestId("drafting-hub-awaiting-review");
    expect(reviewCard).toHaveTextContent("Awaiting review (1)");
    expect(reviewCard).toHaveTextContent("Affidavit");
    expect(reviewCard).toHaveTextContent("Submitted for review");
    expect(reviewCard).toHaveTextContent("19-12-2026");
    expect(screen.getByTestId("drafting-hub-review-draft-d-42")).toHaveAttribute(
      "href",
      "/app/matters/m1/drafts/d-42",
    );
    expect(fetchTodayViewMock).toHaveBeenCalledWith({ horizonDays: 7 });
  });

  it("with no matter, says why in one sentence and gives one button to a person who may create one", async () => {
    canCreateMatter.current = true;
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<DraftingHubPage />));
    expect(await screen.findByText("Every draft belongs to a matter, so create a matter to start drafting.")).toBeVisible();
    expect(screen.getByRole("link", { name: "New matter" })).toHaveAttribute("href", "/app/matters?new=1");
    expect(screen.queryByTestId("drafting-hub-new-draft")).toBeNull();
  });

  it("with no matter, tells a person who cannot create one whom to ask, with no button", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<DraftingHubPage />));
    // True whether the firm has no matter or has many this person cannot open.
    expect(await screen.findByText("There is no matter you can open yet. Ask a workspace admin to create one or add you to one.")).toBeVisible();
    expect(screen.getByText("No matters to show")).toBeVisible();
    expect(screen.queryByRole("link", { name: "New matter" })).not.toBeInTheDocument();
  });

  it("surfaces an error state when listMatters fails even if fetchTodayView fails", async () => {
    fetchTodayViewMock.mockRejectedValue(new Error("today failed"));
    listMattersMock.mockRejectedValue(new Error("network"));
    render(withClient(<DraftingHubPage />));
    expect(
      await screen.findByText(/Could not load matters/i),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("drafting-hub-awaiting-review")).toBeNull();
  });
});
