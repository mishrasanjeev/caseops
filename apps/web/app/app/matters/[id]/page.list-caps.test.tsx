import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const pad = (value: number) => String(value).padStart(2, "0");

// Cap (6) + 5: the card said "Every state change on this matter" and showed six.
const ACTIVITY = Array.from({ length: 11 }, (_, index) => ({
  id: `activity-${index + 1}`,
  title: `Activity event ${pad(index + 1)}`,
  detail: null,
  actor_name: "Asha Rao",
  event_type: "matter_updated",
  created_at: "2026-07-15T08:30:00Z",
}));

// Cap (3) + 5: notes beyond the third were not shown anywhere in the app.
const NOTES = Array.from({ length: 8 }, (_, index) => ({
  id: `note-${index + 1}`,
  author_name: "Asha Rao",
  body: `Matter note body ${pad(index + 1)}`,
  created_at: "2026-07-15T08:30:00Z",
}));

const { workspace } = vi.hoisted(() => ({ workspace: { data: null as unknown } }));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspace.data }),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchBenchStrategy: vi.fn().mockResolvedValue({
    matter_id: "m-1",
    bench_judge_ids: [],
    total_decisions_indexed: 0,
    evidence_quality: "insufficient",
    top_authorities: [],
    top_statute_sections: [],
    disclaimer: "Statistical analysis based on indexed decisions only.",
  }),
  listMatterTags: vi.fn().mockResolvedValue({ tags: [] }),
  listCompanyUsers: vi.fn().mockResolvedValue({ users: [] }),
  fetchResponsibleLawyerCandidates: vi.fn().mockResolvedValue({ matter_id: "m-1", membership_ids: [] }),
  assignMatterTag: vi.fn(),
  removeMatterTag: vi.fn(),
  createMatterTag: vi.fn(),
  fetchNotificationPreferences: vi.fn().mockResolvedValue({ tenant: { channels: {} } }),
  fetchMatterIpLinks: vi.fn().mockResolvedValue({ matter_id: "m-1", links: [], count: 0, active_count: 0 }),
  fetchMatterNextAction: vi.fn().mockResolvedValue(null),
  fetchMatterClientVerification: vi.fn().mockResolvedValue({ matter_id: "m-1", clients: [] }),
  listClients: vi.fn().mockResolvedValue({ clients: [], next_cursor: null }),
  assignClientToMatter: vi.fn(),
  unassignClientFromMatter: vi.fn(),
  fetchForumCatalog: vi.fn(),
  listConflictChecks: vi.fn().mockResolvedValue({ matter_id: "m-1", checks: [] }),
  resolveConflictCheck: vi.fn(),
  runConflictCheck: vi.fn(),
  transitionMatterStatus: vi.fn(),
  updateMatter: vi.fn(),
  fetchOutsideCounselRecommendations: vi.fn().mockResolvedValue({ matter_id: "m-1", results: [] }),
}));

vi.mock("@/lib/capabilities", () => ({ useCapability: () => false }));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m-1" }) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import MatterOverviewPage from "@/app/app/matters/[id]/page";

// Overview summaries: tasks cap (5) + 5 and hearings cap (4) + 5. Each card
// showed its first rows with no count and no link to the full tab.
const TASKS = Array.from({ length: 10 }, (_, index) => ({
  id: `task-${index + 1}`,
  title: `Open task ${pad(index + 1)}`,
  status: "todo",
  owner_name: null,
  due_on: null,
}));
const FUTURE_HEARING_DATE = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();
const HEARINGS = Array.from({ length: 9 }, (_, index) => ({
  id: `hearing-${index + 1}`,
  hearing_type: `Hearing ${pad(index + 1)}`,
  status: "scheduled",
  hearing_on: FUTURE_HEARING_DATE,
}));

function renderOverview({ tasks = [], hearings = [] }: { tasks?: unknown[]; hearings?: unknown[] } = {}) {
  workspace.data = {
    matter: {
      id: "m-1",
      title: "Test Matter",
      matter_code: "T-1",
      opposing_party: null,
      description: "A short description.",
      status: "active",
      lifecycle_version: 3,
      practice_area: "Civil",
      forum_level: "high_court",
      court_forum_number: "Court 7",
      updated_at: "2026-07-15T08:30:00Z",
    },
    tasks,
    hearings,
    court_orders: [],
    activity: ACTIVITY,
    notes: NOTES,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MatterOverviewPage />
    </QueryClientProvider>,
  );
}

describe("MatterOverviewPage list caps", () => {
  it("states the activity count and reaches every activity event", async () => {
    const user = userEvent.setup();
    renderOverview();

    expect(await screen.findByText("Activity event 01")).toBeInTheDocument();
    const cap = screen.getByTestId("matter-activity-cap");
    expect(within(cap).getByTestId("matter-activity-cap-count")).toHaveTextContent(
      "Showing 6 of 11 events.",
    );
    expect(screen.queryByText("Activity event 07")).not.toBeInTheDocument();

    await user.click(within(cap).getByRole("button", { name: "Show all 11" }));

    for (const event of ACTIVITY) expect(screen.getByText(event.title)).toBeInTheDocument();
  });

  it("states the note count and reaches every note", async () => {
    const user = userEvent.setup();
    renderOverview();

    expect(await screen.findByText("Matter note body 01")).toBeInTheDocument();
    const cap = screen.getByTestId("matter-notes-cap");
    expect(within(cap).getByTestId("matter-notes-cap-count")).toHaveTextContent(
      "Showing 3 of 8 notes.",
    );
    expect(screen.queryByText("Matter note body 04")).not.toBeInTheDocument();

    await user.click(within(cap).getByRole("button", { name: "Show all 8" }));

    for (const note of NOTES) expect(screen.getByText(note.body)).toBeInTheDocument();
  });

  it("summarises open tasks with the total and a link to the Tasks tab", async () => {
    renderOverview({ tasks: TASKS });

    expect(await screen.findByText("Open task 01")).toBeInTheDocument();
    const count = screen.getByTestId("matter-overview-tasks-count");
    expect(count).toHaveTextContent("Showing 5 of 10 open tasks.");
    expect(within(count).getByRole("link", { name: "View all tasks" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/tasks",
    );
    expect(screen.queryByText("Open task 06")).not.toBeInTheDocument();
  });

  it("summarises upcoming hearings with the total and a link to the Hearings tab", async () => {
    renderOverview({ hearings: HEARINGS });

    expect(await screen.findByText("Hearing 01")).toBeInTheDocument();
    const count = screen.getByTestId("matter-overview-hearings-count");
    expect(count).toHaveTextContent("Showing 4 of 9 upcoming hearings.");
    expect(within(count).getByRole("link", { name: "View all hearings" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/hearings",
    );
  });
});
