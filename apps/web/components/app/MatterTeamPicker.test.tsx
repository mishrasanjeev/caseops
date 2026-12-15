import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  assignMatterTeamMock,
  bulkAssignTeamMattersMock,
  listMatterSharedTeamsMock,
  listTeamsMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  assignMatterTeamMock: vi.fn(),
  bulkAssignTeamMattersMock: vi.fn(),
  listMatterSharedTeamsMock: vi.fn(),
  listTeamsMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignMatterTeam: assignMatterTeamMock,
  listTeams: listTeamsMock,
}));

vi.mock("@/lib/api/teams-workflow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/teams-workflow")>()),
  bulkAssignTeamMatters: bulkAssignTeamMattersMock,
  listMatterSharedTeams: listMatterSharedTeamsMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";

describe("MatterTeamPicker", () => {
  beforeEach(() => {
    assignMatterTeamMock.mockReset();
    bulkAssignTeamMattersMock.mockReset();
    listMatterSharedTeamsMock.mockReset();
    listTeamsMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
    listTeamsMock.mockResolvedValue({
      team_scoping_enabled: true,
      teams: [
        { id: "team-1", name: "Litigation" },
        { id: "team-2", name: "Corporate" },
      ],
    });
    listMatterSharedTeamsMock.mockResolvedValue({ grants: [] });
    assignMatterTeamMock.mockResolvedValue({ id: "matter-42", team_id: "team-1" });
  });

  it("invalidates ['matters', matterId, 'workspace'] after assigning a team", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId={null}
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    const trigger = await screen.findByRole("combobox");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Litigation" }));

    await waitFor(() =>
      expect(assignMatterTeamMock).toHaveBeenCalledWith({
        matterId: "matter-42",
        teamId: "team-1",
        expectedUpdatedAt: "2026-12-10T00:00:00Z",
      }),
    );

    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["matters", "matter-42", "workspace"],
      }),
    );
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ["matter-workspace", "matter-42"],
    });
  });

  it("BUG-13: constrains Shared Teams grant form and disables team select when all active teams are already granted", async () => {
    const user = userEvent.setup();
    listMatterSharedTeamsMock.mockResolvedValue({
      grants: [
        {
          grant_id: "g-1",
          team_id: "team-1",
          team_name: "Litigation",
          access_level: "view",
          member_count: 3,
        },
        {
          grant_id: "g-2",
          team_id: "team-2",
          team_name: "Corporate",
          access_level: "manage",
          member_count: 2,
        },
      ],
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId="team-1"
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("matter-shared-teams-trigger"));

    const form = await screen.findByTestId("shared-teams-grant-form");
    expect(form).toHaveClass(
      "w-full",
      "min-w-0",
      "sm:grid-cols-[minmax(0,1fr)_130px_auto]",
    );

    const teamSelect = screen.getByTestId("shared-team-select");
    await waitFor(() => expect(teamSelect).toBeDisabled());
    expect(teamSelect).toHaveClass("w-full", "min-w-0", "max-w-full", "truncate");
    expect(teamSelect).toHaveTextContent("All active teams already granted");

    const levelSelect = screen.getByTestId("shared-team-level");
    expect(levelSelect).toBeDisabled();
    expect(levelSelect).toHaveClass("w-full", "min-w-0");

    const grantButton = screen.getByTestId("shared-team-grant-submit");
    expect(grantButton).toBeDisabled();
    expect(grantButton).toHaveClass("shrink-0", "whitespace-nowrap");
  });

  it("BUG-13: keeps team select enabled and allows granting when ungranted teams exist", async () => {
    const user = userEvent.setup();
    listMatterSharedTeamsMock.mockResolvedValue({
      grants: [
        {
          grant_id: "g-1",
          team_id: "team-1",
          team_name: "Litigation",
          access_level: "view",
          member_count: 3,
        },
      ],
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId="team-1"
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("matter-shared-teams-trigger"));

    const teamSelect = await screen.findByTestId("shared-team-select");
    await waitFor(() => expect(teamSelect).toBeEnabled());
    expect(screen.getByTestId("shared-team-grant-submit")).toBeDisabled();

    await user.selectOptions(teamSelect, "team-2");
    expect(screen.getByTestId("shared-team-grant-submit")).toBeEnabled();
  });
});
